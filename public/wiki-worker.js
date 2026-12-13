// Keep parsing and full-text scans off the character sheet's UI thread.
const rows = [];
const topics = new Map();
const collator = new Intl.Collator('en', { numeric: true });
const fold = text => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const categories = new Set();
const books = new Map();
const priorities = ['Spells','Conditions','Skills','Actions','Items','Monsters','Rules','Feats'];
const rank = row => priorities.includes(row.kind) ? priorities.indexOf(row.kind) : 20;

function plain(block) {
  if (block.facts) return block.facts.map(pair => pair.join(' · ')).join('\n');
  if (block.table) return [block.columns, ...block.table].map(row => row.join(' · ')).join('\n');
  if (block.list) return block.list.join('\n');
  if (block.links) return block.links.map(pair => pair[0]).join(', ');
  if (block.scores) return block.scores.map((v,i) => ['STR','DEX','CON','INT','WIS','CHA'][i] + ' ' + v).join(' · ');
  return block.text || block.heading || block.quote || '';
}

// Keep postings in the worker, shared by both search surfaces. Each pair is
// [document ID, frequency]. Index versions separately so terms from two
// editions can't combine to make a match that neither edition contains.
const postings = new Map();
let totalLength = 0;
const terms = text => text.split(' ').filter(Boolean);

function indexRow(row) {
  const counts = new Map();
  const body = terms(fold(row.blocks.map(plain).join(' ')));
  row.length = body.length;
  totalLength += body.length;
  for (const word of body) counts.set(word, (counts.get(word) ?? 0) + 1);
  for (const word of terms(row.title + ' ' + fold(row.context))) {
    counts.set(word, (counts.get(word) ?? 0) + 3);
  }
  for (const [word, frequency] of counts) {
    if (!postings.has(word)) postings.set(word, []);
    postings.get(word).push(row.id, frequency);
  }
}

// BM25 with k1 = 1.2, b = 0.75. Require all terms, in any order, and
// normalize for length so long chapters don't crowd out relevant rules.
function bm25(words) {
  const scores = new Float64Array(rows.length);
  const matches = new Uint32Array(rows.length);
  const average = totalLength / rows.length || 1;
  const unique = new Set(words);
  for (const word of unique) {
    const list = postings.get(word);
    if (!list) return () => 0;
    const df = list.length / 2;
    const idf = Math.log1p((rows.length - df + 0.5) / (df + 0.5));
    for (let i = 0; i < list.length; i += 2) {
      const id = list[i], tf = list[i+1];
      scores[id] += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * rows[id].length / average));
      matches[id]++;
    }
  }
  return id => matches[id] === unique.size ? scores[id] : 0;
}

async function load() {
  const response = await fetch('wiki/entries.gz', { cache: 'no-cache' });
  if (!response.ok) throw Error('Missing wiki');
  const lines = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream());
  let carry = '';
  for await (const chunk of lines) {
    const batch = (carry + chunk).split('\n');
    carry = batch.pop();
    for (const line of batch) {
      const row = JSON.parse(line);
      if (row.id !== rows.length || !row.blocks?.length) throw Error('Unexpected wiki format');
      row.title = fold(row.name);
      indexRow(row);
      rows.push(row);
      if (!topics.has(row.topic)) topics.set(row.topic, []);
      topics.get(row.topic).push(row);
      categories.add(row.kind);
      books.set(row.source, row.book);
    }
  }
  if (!rows.length || carry) throw Error('Incomplete wiki');
  for (const variants of topics.values()) variants.sort((a,b) => a.edition - b.edition || collator.compare(a.year,b.year));
  postMessage({ categories: [...categories].sort(), books: [...books].sort((a,b) => collator.compare(a[1],b[1])) });
}

function summary({id, topic, name, kind, context, source, year, edition, page}) {
  return {id, topic, name, kind, context, source, year, edition, page};
}

function article(id) {
  const row = rows[id];
  if (!row) return null;
  const {book, blocks, parent, previous, next} = row;
  return {...summary(row), book, blocks, parent, previous, next, variants: topics.get(row.topic).map(summary)};
}

function matches(row, q, words) {
  if (!q) return 1;
  if (row.title === q) return 0;
  if (row.title.startsWith(q)) return 1;
  if (row.title.includes(q)) return 2;
  if (words.every(w => row.title.includes(w))) return 3;
  return -1;
}

// Pins refer to the exact source, edition and chapter, independent of row order.
// Each pinned version gets its own result, even for two editions of one topic.
function pinnedRows(pins) {
  const groups = new Map();
  for (const pin of pins) {
    if (!groups.has(pin.name)) groups.set(pin.name, []);
  }
  for (const row of rows) groups.get(row.name)?.push(row);
  return pins.flatMap(pin => {
    const row = groups.get(pin.name).find(r => r.source === pin.source && r.page === pin.page &&
      r.kind === pin.kind && r.context === pin.context && r.edition === pin.edition);
    return row ? [[row]] : [];
  });
}

const ready = load().catch(() => { postMessage({ error: true }); return false; });
onmessage = async ({ data }) => {
  if (await ready === false) return;
  const { query, category, source, edition, offset = 0, serial } = data;
  if (data.article != null) {
    postMessage({ serial, article: article(data.article) });
    return;
  }
  const q = fold(query);
  const words = terms(q);
  const relevance = q.length >= 3 ? bm25(words) : () => 0;
  const buckets = [[], [], [], [], []];
  for (const variants of data.pins ? pinnedRows(data.pins) : topics.values()) {
    const first = variants[0];
    if (category && first.kind !== category) continue;
    if (!data.pins && first.spoiler && category !== 'Adventures' && !(source && first.kind !== 'Adventures')) continue;
    let best = 5;
    let chosen;
    let weight = 0;
    for (const row of variants) {
      if (source && row.source !== source || edition != null && row.edition !== edition) continue;
      const titleRank = matches(row, q, words);
      const value = titleRank === -1 ? relevance(row.id) : 0;
      if (titleRank === -1 && !value) continue;
      const score = value ? 4 : titleRank;
      if (score < best || (score === best && (row.id === data.selected || (chosen.id !== data.selected && value > weight)))) {
        best = score;
        weight = value;
        chosen = row;
      }
    }
    if (chosen) buckets[!data.pins && !q && !category && !source && chosen.kind === 'Conditions' ? 0 : best].push(chosen);
  }
  for (const bucket of data.pins ? [] : buckets.slice(0,4)) {
    bucket.sort((a,b) => (q ? rank(a) - rank(b) : 0) || collator.compare(a.title,b.title));
  }
  buckets[4].sort((a,b) => relevance(b.id) - relevance(a.id));
  const ordered = buckets.flat();
  const hits = ordered.slice(offset, offset + (data.palette ? 5 : 50)).map(row => {
    const hit = summary(row);
    hit.editions = data.pins ? [row.edition] : [...new Set(topics.get(row.topic).filter(v => !source || v.source === source).map(v => v.edition))];
    if (data.palette) {
      hit.titleMatch = words.every(word => row.title.includes(word));
      const text = row.blocks.map(plain).join('\n');
      const lower = text.toLowerCase();
      const phrase = lower.indexOf(query.toLowerCase());
      const first = phrase >= 0 ? phrase : words.reduce((start, word) => {
        const index = lower.indexOf(word);
        return index < 0 ? start : Math.min(start, index);
      }, Infinity);
      const start = hit.titleMatch || !Number.isFinite(first) || first < 160
        ? 0 : text.lastIndexOf(' ', first - 72) + 1;
      hit.preview = (start ? '…' : '') + text.slice(start, start + 520).trim() + (text.length > start + 520 ? '…' : '');
    }
    return hit;
  });
  const selected = hits.find(hit => hit.id === data.selected) ?? hits[0];
  postMessage({ serial, hits, count: ordered.length, article: !data.palette && selected ? article(selected.id) : null });
};
