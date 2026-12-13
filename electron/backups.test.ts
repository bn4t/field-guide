import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BackupManager, backupNameFor, isSafeBackupName, type SnapshotFile } from './backups';
import { fileNameForKey, FileStore } from './store';

const quiet = { warn() {}, error() {} };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let root: string;
let dataDir: string;
let backupsDir: string;
const cleanups: (() => void)[] = [];

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-backups-'));
  dataDir = path.join(root, 'data');
  backupsDir = path.join(root, 'backups');
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  fs.rmSync(root, { recursive: true, force: true });
});

function setup(options: ConstructorParameters<typeof BackupManager>[2] = {}) {
  const store = FileStore.open(dataDir, { log: quiet, debounceMs: 5 });
  const backups = new BackupManager(backupsDir, store, { log: quiet, ...options });
  cleanups.push(() => {
    backups.stop();
    store.dispose();
  });
  return { store, backups };
}

/** A clock that ticks one second per call, starting 2026-11-15T19:04:00Z. */
function ticking(start = Date.UTC(2026, 10, 15, 19, 4, 0)) {
  let t = start - 1000;
  return () => new Date((t += 1000));
}

const readBackup = (name: string) => JSON.parse(fs.readFileSync(path.join(backupsDir, name), 'utf8')) as SnapshotFile;

describe('snapshots', () => {
  it('writes the documented file format', async () => {
    const { store, backups } = setup({ now: ticking() });
    store.set('fg.state.artificer', '{"hp":30}');
    const name = await backups.snapshotNow();
    expect(name).toBe('2026-11-15T19-04-00.json');
    expect(readBackup(name)).toEqual({
      app: 'field-guide',
      kind: 'snapshot',
      version: 1,
      createdAt: '2026-11-15T19:04:00.000Z',
      data: { 'fg.state.artificer': '{"hp":30}' },
    });
    expect(await backups.list()).toEqual([
      { name, createdAt: '2026-11-15T19:04:00.000Z', size: fs.statSync(path.join(backupsDir, name)).size },
    ]);
  });

  it('keeps only the newest 30 and leaves foreign files alone', async () => {
    const { store, backups } = setup({ now: ticking() });
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.writeFileSync(path.join(backupsDir, 'my-campaign-export.json'), '{}');
    const names: string[] = [];
    for (let i = 0; i < 35; i++) {
      store.set('fg.state.artificer', JSON.stringify({ hp: i }));
      names.push(await backups.snapshotNow());
    }
    const managed = (await backups.list()).filter((b) => b.name !== 'my-campaign-export.json');
    expect(managed.map((b) => b.name)).toEqual(names.slice(5).reverse());
    expect(readBackup(managed[0]!.name).data).toEqual({ 'fg.state.artificer': '{"hp":34}' });
    expect(fs.existsSync(path.join(backupsDir, 'my-campaign-export.json'))).toBe(true);
    expect(fs.readdirSync(backupsDir)).toHaveLength(31);
  });

  it('gives same-second snapshots distinct names, newest first', async () => {
    const fixed = new Date(Date.UTC(2026, 10, 15, 19, 4, 0));
    const { store, backups } = setup({ now: () => fixed });
    store.set('a', '1');
    const first = await backups.snapshotNow();
    const second = await backups.snapshotNow();
    expect([first, second]).toEqual(['2026-11-15T19-04-00.json', '2026-11-15T19-04-00-1.json']);
    expect((await backups.list()).map((b) => b.name)).toEqual([second, first]);
  });

  it('skips the startup snapshot when data is empty or unchanged', async () => {
    const { store, backups } = setup({ now: ticking() });
    expect(await backups.snapshotIfChanged()).toBeNull();
    store.set('a', '1');
    expect(await backups.snapshotIfChanged()).not.toBeNull();
    expect(await backups.snapshotIfChanged()).toBeNull();
    store.set('a', '2');
    expect(await backups.snapshotIfChanged()).not.toBeNull();
    expect(await backups.list()).toHaveLength(2);
  });

  it('snapshots automatically at most once per interval while data changes', async () => {
    const { store, backups } = setup({ intervalMs: 120 });
    backups.start();
    for (let i = 0; i < 5; i++) store.set('a', String(i));
    await sleep(60);
    expect(await backups.list()).toHaveLength(0);
    await sleep(160);
    expect(await backups.list()).toHaveLength(1);
    await sleep(200); // quiet: no new snapshot
    expect(await backups.list()).toHaveLength(1);
    store.set('a', 'later');
    await sleep(80);
    expect(await backups.list()).toHaveLength(2);
  });
});

describe('restore', () => {
  it('snapshots current data, replaces every key and returns the map', async () => {
    const { store, backups } = setup({ now: ticking() });
    store.set('fg.state.artificer', '{"hp":30}');
    store.set('fg.journal.bard', '["day one"]');
    const good = await backups.snapshotNow();

    store.set('fg.state.artificer', '{"hp":0}');
    store.remove('fg.journal.bard');
    store.set('fg.settings', '{"theme":"light"}');
    await store.flush();

    const result = await backups.restore(good);
    expect(result.data).toEqual({ 'fg.state.artificer': '{"hp":30}', 'fg.journal.bard': '["day one"]' });
    expect(store.snapshot()).toEqual(result.data);
    expect(result.changes).toEqual(
      expect.arrayContaining([
        { key: 'fg.settings', value: null },
        { key: 'fg.state.artificer', value: '{"hp":30}' },
        { key: 'fg.journal.bard', value: '["day one"]' },
      ]),
    );
    expect(result.changes).toHaveLength(3);

    // On disk already (restore flushes).
    expect(fs.readdirSync(dataDir).sort()).toEqual(
      [fileNameForKey('fg.journal.bard'), fileNameForKey('fg.state.artificer')].sort(),
    );
    expect(fs.readFileSync(path.join(dataDir, fileNameForKey('fg.state.artificer')), 'utf8')).toBe('{"hp":30}');

    // The replaced data was saved first.
    expect(result.safetySnapshot).not.toBeNull();
    expect(readBackup(result.safetySnapshot!).data).toEqual({
      'fg.state.artificer': '{"hp":0}',
      'fg.settings': '{"theme":"light"}',
    });
  });

  it('refuses unsafe names and files that are not snapshots', async () => {
    const { store, backups } = setup({ now: ticking() });
    store.set('a', '1');
    for (const name of ['../data/a.json', '/etc/passwd', '.hidden.json', 'x/y.json', 'notes.txt']) {
      expect(isSafeBackupName(name)).toBe(false);
      await expect(backups.restore(name)).rejects.toThrow('Invalid backup name');
    }
    fs.mkdirSync(backupsDir, { recursive: true });
    fs.writeFileSync(path.join(backupsDir, 'other.json'), JSON.stringify({ hello: 'world' }));
    await expect(backups.restore('other.json')).rejects.toThrow('Not a Field Guide snapshot');
    fs.writeFileSync(
      path.join(backupsDir, 'bad.json'),
      JSON.stringify({ app: 'field-guide', kind: 'snapshot', version: 1, data: { a: 1 } }),
    );
    await expect(backups.restore('bad.json')).rejects.toThrow('not a string');
    expect(store.snapshot()).toEqual({ a: '1' });
  });
});

it('backupNameFor matches the contract example', () => {
  expect(backupNameFor(new Date('2026-11-15T19:04:00.512Z'))).toBe('2026-11-15T19-04-00.json');
  expect(backupNameFor(new Date('2026-11-15T19:04:00.512Z'), 2)).toBe('2026-11-15T19-04-00-2.json');
});
