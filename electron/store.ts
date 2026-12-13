import * as fs from 'node:fs';
import * as path from 'node:path';

import { atomicWriteFile, isTempFile, nodeIo, type AtomicIo } from './atomic-write';
import { MAX_KEY_LENGTH, MAX_VALUE_LENGTH } from './ipc-channels';

/**
 * Key/value store backed by one file per key: `<dir>/<encoded-key>.json` holds the raw
 * string value. Plain Node module (no Electron) so it can be unit tested against a temp dir.
 *
 * - Reads happen once, synchronously, in {@link FileStore.open}; afterwards memory is the
 *   source of truth and `snapshot()` never touches the disk.
 * - Writes are debounced per key (coalescing bursts), serialized per key, and atomic.
 * - Unreadable files are moved to `<dir>/corrupt/` instead of being deleted.
 */

export interface StoreChange {
  key: string;
  /** null = removed. */
  value: string | null;
}

export interface Logger {
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface FileStoreOptions {
  /** Quiet period before a key is written. Default 150 ms. */
  debounceMs?: number;
  /** Upper bound on how long a constantly-changing key may stay unwritten. Default 1000 ms. */
  maxDelayMs?: number;
  /** Delay before retrying a failed write. Default 2000 ms. */
  retryMs?: number;
  io?: AtomicIo;
  log?: Logger;
}

export interface QuarantinedFile {
  file: string;
  movedTo: string | null;
  reason: string;
}

const SAFE_CHAR = /^[A-Za-z0-9._-]$/;
const ENCODED_NAME = /^(?:[A-Za-z0-9._-]|%[0-9A-F]{2})+$/;
const FILE_EXT = '.json';
export const CORRUPT_DIR = 'corrupt';

/**
 * Reversible, file-name-safe encoding: characters outside `[A-Za-z0-9._-]` become
 * `%XX` per UTF-8 byte (upper-case hex, like encodeURIComponent). A leading `.` is
 * escaped too so no key ever maps to a hidden file.
 */
export function encodeKey(key: string): string {
  let out = '';
  for (const ch of key) {
    if (SAFE_CHAR.test(ch) && !(out === '' && ch === '.')) {
      out += ch;
    } else {
      for (const byte of new TextEncoder().encode(ch)) {
        out += '%' + byte.toString(16).toUpperCase().padStart(2, '0');
      }
    }
  }
  return out;
}

/** Inverse of {@link encodeKey}; null for names {@link encodeKey} would never produce. */
export function decodeKey(encoded: string): string | null {
  if (!ENCODED_NAME.test(encoded)) return null;
  let key: string;
  try {
    key = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  return encodeKey(key) === encoded ? key : null;
}

export function fileNameForKey(key: string): string {
  return encodeKey(key) + FILE_EXT;
}

export function validateKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || key.length === 0) throw new TypeError('Store key must be a non-empty string');
  if (key.length > MAX_KEY_LENGTH) throw new RangeError(`Store key is longer than ${MAX_KEY_LENGTH} characters`);
  if (!key.isWellFormed()) throw new TypeError('Store key contains an unpaired surrogate');
}

export function validateValue(value: unknown): asserts value is string {
  if (typeof value !== 'string') throw new TypeError('Store value must be a string');
  if (value.length > MAX_VALUE_LENGTH) throw new RangeError('Store value is too large');
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Decode a stored file; throws with a reason when the content is clearly damaged. */
export function decodeStoredValue(bytes: Uint8Array): string {
  let text: string;
  try {
    text = utf8.decode(bytes);
  } catch {
    throw new Error('not valid UTF-8');
  }
  if (text.includes('\u0000')) throw new Error('contains NUL bytes');
  // Values are raw strings, but the app stores JSON almost everywhere. Anything that
  // starts like JSON has to parse, which catches truncated or half-written files.
  const first = text.trimStart()[0];
  if (first === '{' || first === '[' || first === '"') {
    try {
      JSON.parse(text);
    } catch {
      throw new Error('truncated or invalid JSON');
    }
  }
  return text;
}

export class FileStore {
  readonly corruptDir: string;
  readonly quarantined: QuarantinedFile[] = [];

  private readonly values = new Map<string, string>();
  /** Desired on-disk state not yet handed to a write (null = delete). */
  private readonly pending = new Map<string, string | null>();
  private readonly firstPendingAt = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Tail of the per-key write chain; writes for one key never overlap. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly listeners = new Set<(change: StoreChange) => void>();

  private readonly debounceMs: number;
  private readonly maxDelayMs: number;
  private readonly retryMs: number;
  private readonly io: AtomicIo;
  private readonly log: Logger;
  private disposed = false;

  private constructor(
    readonly dir: string,
    options: FileStoreOptions,
  ) {
    this.corruptDir = path.join(dir, CORRUPT_DIR);
    this.debounceMs = options.debounceMs ?? 150;
    this.maxDelayMs = options.maxDelayMs ?? 1000;
    this.retryMs = options.retryMs ?? 2000;
    this.io = options.io ?? nodeIo;
    this.log = options.log ?? console;
  }

  /** Create the folder if needed and load every key synchronously. */
  static open(dir: string, options: FileStoreOptions = {}): FileStore {
    const store = new FileStore(path.resolve(dir), options);
    store.loadSync();
    return store;
  }

  // ── reads ────────────────────────────────────────────────────────────────

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.values);
  }

  get(key: string): string | undefined {
    return this.values.get(key);
  }

  has(key: string): boolean {
    return this.values.has(key);
  }

  get size(): number {
    return this.values.size;
  }

  fileFor(key: string): string {
    return path.join(this.dir, fileNameForKey(key));
  }

  /** Internal change notifications (every set/remove, any origin). */
  onChange(listener: (change: StoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ── writes ───────────────────────────────────────────────────────────────

  /** Returns false when the value was already stored (nothing to write or broadcast). */
  set(key: string, value: string): boolean {
    validateKey(key);
    validateValue(value);
    if (this.values.get(key) === value) return false;
    this.values.set(key, value);
    this.queue(key, value);
    this.emit({ key, value });
    return true;
  }

  remove(key: string): boolean {
    validateKey(key);
    if (!this.values.has(key)) return false;
    this.values.delete(key);
    this.queue(key, null);
    this.emit({ key, value: null });
    return true;
  }

  /** Make the store equal to `data`; returns the keys that actually changed. */
  replaceAll(data: Record<string, string>): StoreChange[] {
    for (const [key, value] of Object.entries(data)) {
      validateKey(key);
      validateValue(value);
    }
    const changes: StoreChange[] = [];
    for (const key of [...this.values.keys()]) {
      if (!Object.hasOwn(data, key) && this.remove(key)) changes.push({ key, value: null });
    }
    for (const [key, value] of Object.entries(data)) {
      if (this.set(key, value)) changes.push({ key, value });
    }
    return changes;
  }

  /**
   * Start every pending write now and resolve once everything queued so far is on disk.
   * Rejects with the first write error (the failed value stays queued for a retry).
   */
  async flush(): Promise<void> {
    for (let pass = 0; pass < 3; pass++) {
      for (const timer of this.timers.values()) clearTimeout(timer);
      this.timers.clear();
      const started = [...this.pending.keys()].map((key) => this.startWrite(key));
      const results = await Promise.allSettled([...started, ...this.chains.values()]);
      const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failure) throw failure.reason;
      if (this.pending.size === 0) return;
    }
  }

  /** Stop timers (tests / shutdown after flush). Pending writes are dropped. */
  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.listeners.clear();
  }

  // ── internals ────────────────────────────────────────────────────────────

  private emit(change: StoreChange): void {
    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch (err) {
        this.log.error('[store] change listener failed', err);
      }
    }
  }

  private queue(key: string, value: string | null): void {
    this.pending.set(key, value);
    const now = Date.now();
    if (!this.firstPendingAt.has(key)) this.firstPendingAt.set(key, now);
    const deadline = this.firstPendingAt.get(key)! + this.maxDelayMs;
    this.schedule(key, Math.max(0, Math.min(this.debounceMs, deadline - now)));
  }

  private schedule(key: string, delay: number): void {
    if (this.disposed) return;
    const existing = this.timers.get(key);
    if (existing) clearTimeout(existing);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.startWrite(key).catch(() => undefined); // logged in writeKey
      }, delay),
    );
  }

  private startWrite(key: string): Promise<void> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.writeKey(key));
    this.chains.set(key, run);
    run
      .finally(() => {
        if (this.chains.get(key) === run) this.chains.delete(key);
      })
      .catch(() => undefined);
    return run;
  }

  private async writeKey(key: string): Promise<void> {
    if (!this.pending.has(key)) return; // coalesced into an earlier write
    const value = this.pending.get(key)!;
    this.pending.delete(key);
    this.firstPendingAt.delete(key);
    const file = this.fileFor(key);
    try {
      if (value === null) {
        await this.io.unlink(file).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') throw err;
        });
      } else {
        await atomicWriteFile(file, value, this.io);
      }
    } catch (err) {
      this.log.error(`[store] writing ${path.basename(file)} failed`, err);
      if (!this.pending.has(key)) {
        // Nothing newer arrived meanwhile: keep this value and try again later.
        this.pending.set(key, value);
        this.firstPendingAt.set(key, Date.now());
        this.schedule(key, this.retryMs);
      }
      throw err;
    }
  }

  private loadSync(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    for (const entry of fs.readdirSync(this.dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const name = entry.name;
      const file = path.join(this.dir, name);
      if (isTempFile(name)) {
        // Leftover from a write that never reached its rename; the target is intact.
        try {
          fs.unlinkSync(file);
        } catch {
          /* ignore */
        }
        continue;
      }
      if (!name.endsWith(FILE_EXT) || name.startsWith('.')) continue;
      const key = decodeKey(name.slice(0, -FILE_EXT.length));
      if (key === null) {
        this.quarantine(file, 'file name is not an encoded store key');
        continue;
      }
      try {
        this.values.set(key, decodeStoredValue(fs.readFileSync(file)));
      } catch (err) {
        this.quarantine(file, err instanceof Error ? err.message : String(err));
      }
    }
  }

  private quarantine(file: string, reason: string): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const movedTo = path.join(this.corruptDir, `${stamp}-${path.basename(file)}`);
    try {
      fs.mkdirSync(this.corruptDir, { recursive: true });
      fs.renameSync(file, movedTo);
      this.log.warn(`[store] moved unreadable ${path.basename(file)} to corrupt/ (${reason})`);
      this.quarantined.push({ file, movedTo, reason });
    } catch (err) {
      this.log.error(`[store] could not quarantine ${path.basename(file)} (${reason})`, err);
      this.quarantined.push({ file, movedTo: null, reason });
    }
  }
}
