import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

import { atomicWriteFile } from './atomic-write';
import type { FileStore, Logger, StoreChange } from './store';

/** Mirrors `StoredBackup` in src/app/platform/bridge.ts. */
export interface BackupInfo {
  name: string;
  createdAt: string;
  size: number;
}

export interface SnapshotFile {
  app: 'field-guide';
  kind: 'snapshot';
  version: 1;
  createdAt: string;
  data: Record<string, string>;
}

export interface BackupManagerOptions {
  /** Snapshots to keep. Default 30. */
  keep?: number;
  /** Minimum time between automatic snapshots while data changes. Default 10 minutes. */
  intervalMs?: number;
  now?: () => Date;
  log?: Logger;
}

export interface RestoreResult {
  data: Record<string, string>;
  changes: StoreChange[];
  /** Snapshot of the data that was replaced, or null when the store was empty. */
  safetySnapshot: string | null;
}

/** "2026-11-15T19-04-00.json", with "-1", "-2", … appended on a same-second collision. */
const NAME_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d+))?\.json$/;
const MAX_BACKUP_BYTES = 64 * 1024 * 1024;

export function backupNameFor(date: Date, attempt = 0): string {
  const base = date.toISOString().slice(0, 19).replace(/:/g, '-');
  return attempt === 0 ? `${base}.json` : `${base}-${attempt}.json`;
}

function parseName(name: string): { time: number; seq: number } | null {
  const m = NAME_PATTERN.exec(name);
  if (!m) return null;
  const time = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.000Z`);
  return Number.isNaN(time) ? null : { time, seq: m[5] ? Number(m[5]) : 0 };
}

/** Backup names come from the renderer: only plain file names inside the folder are allowed. */
export function isSafeBackupName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 128 &&
    name === path.basename(name) &&
    !name.startsWith('.') &&
    name.endsWith('.json') &&
    !/[\\/\0]/.test(name)
  );
}

export function parseSnapshot(text: string): SnapshotFile {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') throw new Error('Backup is not a JSON object');
  const file = parsed as Partial<SnapshotFile>;
  if (file.app !== 'field-guide' || file.kind !== 'snapshot') throw new Error('Not a Field Guide snapshot');
  if (file.version !== 1) throw new Error(`Unsupported snapshot version ${String(file.version)}`);
  const data = file.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Snapshot has no data');
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== 'string') throw new Error(`Snapshot value for "${key}" is not a string`);
  }
  return file as SnapshotFile;
}

function sameData(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  return ak.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
}

export class BackupManager {
  private readonly keep: number;
  private readonly intervalMs: number;
  private readonly now: () => Date;
  private readonly log: Logger;

  /** Serializes snapshot/restore/rotation so names and rotation never race. */
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private lastSnapshotAt = 0;
  private dirty = false;

  constructor(
    readonly dir: string,
    private readonly store: FileStore,
    options: BackupManagerOptions = {},
  ) {
    this.keep = options.keep ?? 30;
    this.intervalMs = options.intervalMs ?? 10 * 60 * 1000;
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? console;
  }

  /** Watch the store and snapshot at most every `intervalMs` while data keeps changing. */
  start(): void {
    if (this.unsubscribe) return;
    if (this.lastSnapshotAt === 0) this.lastSnapshotAt = this.now().getTime();
    this.unsubscribe = this.store.onChange(() => this.noteChange());
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Newest first. */
  async list(): Promise<BackupInfo[]> {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(this.dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const rows: { info: BackupInfo; time: number; seq: number }[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !isSafeBackupName(entry.name)) continue;
      let stat: fs.Stats;
      try {
        stat = await fsp.stat(path.join(this.dir, entry.name));
      } catch {
        continue;
      }
      const parsed = parseName(entry.name);
      const time = parsed?.time ?? stat.mtimeMs;
      rows.push({
        info: { name: entry.name, createdAt: new Date(time).toISOString(), size: stat.size },
        time,
        seq: parsed?.seq ?? 0,
      });
    }
    rows.sort((a, b) => b.time - a.time || b.seq - a.seq || (a.info.name < b.info.name ? 1 : -1));
    return rows.map((r) => r.info);
  }

  /** Write a snapshot of every key now; resolves with the file name. */
  snapshotNow(): Promise<string> {
    return this.enqueue(() => this.writeSnapshot());
  }

  /** Startup snapshot: skipped when the store is empty or identical to the newest backup. */
  snapshotIfChanged(): Promise<string | null> {
    return this.enqueue(async () => {
      if (this.store.size === 0) return null;
      const newest = (await this.list()).find((b) => parseName(b.name));
      if (newest) {
        try {
          const previous = parseSnapshot(await fsp.readFile(path.join(this.dir, newest.name), 'utf8'));
          if (sameData(previous.data, this.store.snapshot())) {
            this.lastSnapshotAt = this.now().getTime();
            return null;
          }
        } catch {
          // unreadable newest backup: write a fresh one
        }
      }
      return this.writeSnapshot();
    });
  }

  /** Snapshot the current data, then replace every key with the named backup's data. */
  restore(name: string): Promise<RestoreResult> {
    return this.enqueue(async () => {
      if (!isSafeBackupName(name)) throw new Error('Invalid backup name');
      const file = path.join(this.dir, name);
      const stat = await fsp.stat(file);
      if (stat.size > MAX_BACKUP_BYTES) throw new Error('Backup file is too large');
      const snapshot = parseSnapshot(await fsp.readFile(file, 'utf8'));
      const safetySnapshot = this.store.size > 0 ? await this.writeSnapshot() : null;
      const changes = this.store.replaceAll(snapshot.data);
      await this.store.flush();
      return { data: this.store.snapshot(), changes, safetySnapshot };
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async writeSnapshot(): Promise<string> {
    await fsp.mkdir(this.dir, { recursive: true });
    const created = this.now();
    const body: SnapshotFile = {
      app: 'field-guide',
      kind: 'snapshot',
      version: 1,
      createdAt: created.toISOString(),
      data: this.store.snapshot(),
    };
    let name = backupNameFor(created);
    for (let attempt = 1; fs.existsSync(path.join(this.dir, name)); attempt++) {
      name = backupNameFor(created, attempt);
    }
    await atomicWriteFile(path.join(this.dir, name), JSON.stringify(body, null, 2));
    this.lastSnapshotAt = created.getTime();
    this.dirty = false;
    await this.rotate();
    return name;
  }

  /** Keep the newest `keep` snapshots this app wrote; never touches other files. */
  private async rotate(): Promise<void> {
    const managed = (await this.list()).filter((b) => parseName(b.name));
    for (const old of managed.slice(this.keep)) {
      try {
        await fsp.unlink(path.join(this.dir, old.name));
      } catch (err) {
        this.log.warn(`[backups] could not remove old backup ${old.name}`, err);
      }
    }
  }

  private noteChange(): void {
    this.dirty = true;
    if (this.timer) return;
    const elapsed = this.now().getTime() - this.lastSnapshotAt;
    const delay = Math.max(0, Math.min(this.intervalMs, this.intervalMs - elapsed));
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.dirty) return;
      this.snapshotNow().catch((err) => this.log.error('[backups] automatic snapshot failed', err));
    }, delay);
  }
}
