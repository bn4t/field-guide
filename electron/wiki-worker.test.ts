import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Results } from '../src/app/game/wiki';

function searchIndex() {
  // Exercise the same compressed stream as a packaged build with synthetic data.
  const rows = [
    { name: 'Beacon', body: 'Ember and old wax.', topic: 0 },
    { name: 'Beacon', body: 'Flame and new wax.', topic: 0, edition: 2024, source: 'B' },
    { name: 'Beacon tower', body: 'Ember and wax.' },
    { name: 'Long chapter', body: 'Candle wax ' + 'room '.repeat(80) },
    { name: 'Short note', body: 'Wax for a candle.' },
    { name: 'Beacon', body: 'Candle wax', spoiler: true, kind: 'Adventures' },
    { name: 'Index', body: 'Common terms', edition: 0 },
  ].map(({body, ...row}, id) => ({
    id, source: 'A', book: 'Book', year: '2020', context: '', kind: 'Rules', edition: 2014,
    topic: id, blocks: [{text: body}], ...row,
  }));
  const bytes = gzipSync(rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  let response: Results;
  const worker = {
    fetch: async () => new Response(bytes), DecompressionStream, TextDecoderStream,
    postMessage: (result: Results) => { response = result; },
    onmessage: async (_event: unknown) => {},
  };
  runInNewContext(readFileSync('public/wiki-worker.js', 'utf8'), worker);
  return async (query: string, options = {}) => {
    await worker.onmessage({ data: { query, ...options } });
    return response;
  };
}

describe('offline wiki search', () => {
  it('groups editions, keeps the selected source and separates adventure results', async () => {
    const search = searchIndex();
    const all = await search('beacon');
    expect(all.hits.map(h => h.id)).toEqual([0, 2]);
    expect(all.hits[0].editions).toEqual([2014, 2024]);
    expect((await search('beacon', { edition: 2024 })).article?.id).toBe(1);
    expect((await search('beacon', { selected: 1 })).article?.id).toBe(1);
    expect((await search('beacon', { source: 'A', edition: 2024 })).count).toBe(0);
    expect((await search('beacon', { category: 'Adventures' })).article?.id).toBe(5);
    expect((await search('', { edition: 0 })).hits.map(h => h.id)).toEqual([6]);
  });

  it('ranks by length and frequency for scattered terms without mixing editions', async () => {
    const search = searchIndex();
    expect((await search('candle wax')).hits.map(h => h.id)).toEqual([4, 3]);
    expect((await search('flame beacon', { palette: true })).hits[0].preview).toContain('new wax');
    expect((await search('ember flame')).count).toBe(0);
  });
});

describe('pinned pages', () => {
  it('keeps editions separate and matches the original source even after IDs change', async () => {
    const search = searchIndex();
    const { article } = await search('beacon');
    const pins = article!.variants.map(v => ({ ...v, id: v.id + 20 })).reverse();
    expect((await search('', { pins })).hits.map(h => h.id)).toEqual([1, 0]);
    expect((await search('wax', { pins, edition: 2014 })).hits.map(h => h.id)).toEqual([0]);
    expect((await search('', { pins: [] })).count).toBe(0);
    expect((await search('', { pins: [{ ...pins[0], source: 'missing' }] })).count).toBe(0);
  });
});
