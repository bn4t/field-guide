import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isTempFile, nodeIo, type AtomicIo } from './atomic-write';
import { decodeKey, encodeKey, fileNameForKey, FileStore, type FileStoreOptions } from './store';

const quiet = { warn() {}, error() {} };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let dir: string;
const opened: FileStore[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-store-'));
});

afterEach(() => {
  for (const store of opened.splice(0)) store.dispose();
  for (const file of walk(dir)) fs.chmodSync(file, 0o644);
  fs.rmSync(dir, { recursive: true, force: true });
});

function walk(root: string): string[] {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(root, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

function open(options: FileStoreOptions = {}): FileStore {
  const store = FileStore.open(dir, { log: quiet, ...options });
  opened.push(store);
  return store;
}

const read = (key: string) => fs.readFileSync(path.join(dir, fileNameForKey(key)), 'utf8');
const exists = (key: string) => fs.existsSync(path.join(dir, fileNameForKey(key)));
const tempFiles = () => fs.readdirSync(dir).filter(isTempFile);

describe('key encoding', () => {
  const keys = [
    'fg.state.artificer',
    'fg.journal.bard',
    'fg.settings',
    'a/b\\c',
    '../escape',
    '.hidden',
    'with space',
    'percent%41',
    'ümlaut',
    '🐉 dragon',
    'x:y*z?"<>|',
    '__proto__',
    '-',
  ];

  it.each(keys)('round-trips %j through a file-name-safe form', (key) => {
    const encoded = encodeKey(key);
    expect(encoded).toMatch(/^[A-Za-z0-9._%-]+$/);
    expect(encoded.startsWith('.')).toBe(false);
    expect(decodeKey(encoded)).toBe(key);
  });

  it('keeps ordinary keys readable', () => {
    expect(fileNameForKey('fg.state.artificer')).toBe('fg.state.artificer.json');
    expect(fileNameForKey('a/b')).toBe('a%2Fb.json');
  });

  it('rejects names the encoder would never produce', () => {
    for (const name of ['%41', '%2e', '%zz', 'a b', '%2', '']) expect(decodeKey(name)).toBeNull();
  });

  it('persists awkward keys and reloads them', async () => {
    const store = open();
    for (const key of keys) store.set(key, `value of ${key}`);
    await store.flush();
    store.dispose();
    const reloaded = open();
    expect(reloaded.snapshot()).toEqual(Object.fromEntries(keys.map((k) => [k, `value of ${k}`])));
    expect(Object.keys(reloaded.snapshot())).toContain('__proto__');
  });

  it('rejects invalid keys and values', () => {
    const store = open();
    expect(() => store.set('', 'x')).toThrow(TypeError);
    expect(() => store.set('k', 1 as unknown as string)).toThrow(TypeError);
    expect(() => store.set('\uD800', 'x')).toThrow(TypeError);
    expect(() => store.set('k'.repeat(201), 'x')).toThrow(RangeError);
  });
});

describe('atomic writes', () => {
  /** Real fs, but the next write can be made to fail half way through or at the rename. */
  function faultyIo() {
    const state = { fail: null as null | 'write' | 'rename' };
    const io: AtomicIo = {
      ...nodeIo,
      async open(file, flags) {
        const handle = await nodeIo.open(file, flags);
        if (state.fail !== 'write') return handle;
        return new Proxy(handle, {
          get(target, prop) {
            if (prop === 'writeFile') {
              return async (data: string) => {
                await target.writeFile(data.slice(0, 7)); // a partial temp file really exists
                throw Object.assign(new Error('ENOSPC: simulated full disk'), { code: 'ENOSPC' });
              };
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      },
      async rename(from, to) {
        if (state.fail === 'rename') throw Object.assign(new Error('EIO: simulated rename failure'), { code: 'EIO' });
        return nodeIo.rename(from, to);
      },
    };
    return { io, state };
  }

  it.each(['write', 'rename'] as const)('keeps the previous file intact when the %s step fails', async (step) => {
    const { io, state } = faultyIo();
    const store = open({ io, debounceMs: 5, retryMs: 60_000 });
    store.set('fg.state.artificer', '{"hp":30}');
    await store.flush();

    state.fail = step;
    store.set('fg.state.artificer', '{"hp":12,"conditions":["prone"]}');
    await expect(store.flush()).rejects.toThrow(step === 'write' ? 'ENOSPC' : 'EIO');
    expect(read('fg.state.artificer')).toBe('{"hp":30}');
    expect(tempFiles()).toEqual([]);
    expect(store.get('fg.state.artificer')).toBe('{"hp":12,"conditions":["prone"]}');

    state.fail = null;
    await store.flush(); // the failed value stayed queued
    expect(read('fg.state.artificer')).toBe('{"hp":12,"conditions":["prone"]}');
  });

  it('ignores and cleans up temp files left by a crash', () => {
    fs.writeFileSync(path.join(dir, 'fg.settings.json'), '{"theme":"dark"}');
    fs.writeFileSync(path.join(dir, '.fg.settings.json.4242.deadbeef.tmp'), '{"theme":');
    const store = open();
    expect(store.snapshot()).toEqual({ 'fg.settings': '{"theme":"dark"}' });
    expect(tempFiles()).toEqual([]);
  });
});

describe('coalescing and flush', () => {
  function countingIo() {
    const counter = { writes: 0, unlinks: 0 };
    const io: AtomicIo = {
      ...nodeIo,
      open(file, flags) {
        counter.writes++;
        return nodeIo.open(file, flags);
      },
      unlink(file) {
        if (!isTempFile(path.basename(file))) counter.unlinks++;
        return nodeIo.unlink(file);
      },
    };
    return { io, counter };
  }

  it('coalesces a burst into one write per key', async () => {
    const { io, counter } = countingIo();
    const store = open({ io, debounceMs: 50, maxDelayMs: 10_000 });
    for (let hp = 0; hp < 100; hp++) store.set('fg.state.artificer', JSON.stringify({ hp }));
    store.set('fg.settings', '{"theme":"dark"}');
    expect(exists('fg.state.artificer')).toBe(false); // nothing written synchronously
    await store.flush();
    expect(counter.writes).toBe(2);
    expect(read('fg.state.artificer')).toBe('{"hp":99}');
    expect(read('fg.settings')).toBe('{"theme":"dark"}');
  });

  it('writes on its own once the key goes quiet', async () => {
    const { io, counter } = countingIo();
    const store = open({ io, debounceMs: 20 });
    store.set('fg.journal.bard', '["entry"]');
    store.set('fg.journal.bard', '["entry","another"]');
    await sleep(150);
    expect(counter.writes).toBe(1);
    expect(read('fg.journal.bard')).toBe('["entry","another"]');
  });

  it('does not let a constantly changing key go unwritten past maxDelay', async () => {
    const store = open({ debounceMs: 40, maxDelayMs: 100 });
    const started = Date.now();
    while (Date.now() - started < 300) {
      store.set('fg.state.artificer', JSON.stringify({ t: Date.now() }));
      await sleep(10);
    }
    expect(exists('fg.state.artificer')).toBe(true);
  });

  it('skips unchanged values and deletes removed keys', async () => {
    const { io, counter } = countingIo();
    const store = open({ io, debounceMs: 5 });
    expect(store.set('fg.settings', '{}')).toBe(true);
    await store.flush();
    expect(store.set('fg.settings', '{}')).toBe(false);
    await store.flush();
    expect(counter.writes).toBe(1);
    expect(store.remove('fg.settings')).toBe(true);
    expect(store.remove('fg.settings')).toBe(false);
    await store.flush();
    expect(exists('fg.settings')).toBe(false);
    expect(counter.unlinks).toBe(1);
  });

  it('serializes writes per key so the last value wins', async () => {
    const slowIo: AtomicIo = {
      ...nodeIo,
      async rename(from, to) {
        await sleep(30);
        return nodeIo.rename(from, to);
      },
    };
    const store = open({ io: slowIo, debounceMs: 0 });
    store.set('k', '"first"');
    const first = store.flush();
    await sleep(5); // first write is now in flight
    store.set('k', '"second"');
    await Promise.all([first, store.flush()]);
    expect(read('k')).toBe('"second"');
  });

  it('notifies change listeners', () => {
    const store = open();
    const seen: unknown[] = [];
    store.onChange((c) => seen.push(c));
    store.set('a', '1');
    store.remove('a');
    expect(seen).toEqual([
      { key: 'a', value: '1' },
      { key: 'a', value: null },
    ]);
  });
});

describe('corrupt files', () => {
  it('moves unreadable files to corrupt/ and loads the rest', () => {
    fs.writeFileSync(path.join(dir, 'fg.good.json'), '{"ok":true}');
    fs.writeFileSync(path.join(dir, 'fg.plain.json'), 'dark'); // a raw non-JSON string is a valid value
    fs.writeFileSync(path.join(dir, 'fg.truncated.json'), '{"hp": 12, "spells": [');
    fs.writeFileSync(path.join(dir, 'fg.binary.json'), Buffer.from([0xff, 0xfe, 0x00, 0x41]));
    fs.writeFileSync(path.join(dir, 'fg.zeroed.json'), Buffer.alloc(16));
    fs.writeFileSync(path.join(dir, 'bad%zz.json'), '{}');
    fs.writeFileSync(path.join(dir, 'fg.locked.json'), '{"x":1}');
    fs.chmodSync(path.join(dir, 'fg.locked.json'), 0o000);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not ours');

    const store = open();
    expect(store.snapshot()).toEqual({ 'fg.good': '{"ok":true}', 'fg.plain': 'dark' });

    const corrupt = fs.readdirSync(path.join(dir, 'corrupt'));
    const originals = ['fg.truncated.json', 'fg.binary.json', 'fg.zeroed.json', 'bad%zz.json'];
    if (process.getuid?.() !== 0) originals.push('fg.locked.json'); // root can read 000 files
    expect(corrupt).toHaveLength(originals.length);
    for (const name of originals) {
      expect(corrupt.some((c) => c.endsWith(`-${name}`))).toBe(true);
      expect(fs.existsSync(path.join(dir, name))).toBe(false);
    }
    const truncated = corrupt.find((c) => c.endsWith('fg.truncated.json'))!;
    expect(fs.readFileSync(path.join(dir, 'corrupt', truncated), 'utf8')).toBe('{"hp": 12, "spells": [');
    expect(fs.existsSync(path.join(dir, 'notes.txt'))).toBe(true);
    expect(store.quarantined.map((q) => path.basename(q.file)).sort()).toEqual([...originals].sort());

    store.dispose();
    expect(open().snapshot()).toEqual({ 'fg.good': '{"ok":true}', 'fg.plain': 'dark' });
  });
});

describe('replaceAll', () => {
  it('reports exactly the keys that changed', async () => {
    const store = open({ debounceMs: 5 });
    store.set('a', '1');
    store.set('b', '2');
    const changes = store.replaceAll({ a: '1', b: '3', c: '4' });
    expect(changes).toEqual([
      { key: 'b', value: '3' },
      { key: 'c', value: '4' },
    ]);
    expect(store.replaceAll({ c: '4' })).toEqual([
      { key: 'a', value: null },
      { key: 'b', value: null },
    ]);
    await store.flush();
    expect(fs.readdirSync(dir).sort()).toEqual(['c.json']);
  });
});
