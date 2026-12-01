import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, seed, USER } from './helpers.ts';
import { parseQuery, ftsExpression } from '../src/search/query.ts';
import { makeSnippet, Search } from '../src/search/search.ts';
import { EmbeddingIndex, makeProvider, discoverModels, type EmbeddingProvider } from '../src/search/embeddings.ts';

const b = freshBrain('retr');
const ids = seed(b);
const add = (x: any) => b.neurons.create(x, USER);

test('query syntax: filters, phrases, prefixes, excludes', () => {
  const p = parseQuery('project:nexus type:decision tag:"hot path" "tool calling" retr* -garden person:Alice since:2026-01 is:superseded weird:key');
  assert.deepEqual(p.filters.project, ['nexus']);
  assert.deepEqual(p.filters.type, ['decision']);
  assert.deepEqual(p.filters.tag, ['hot path']);
  assert.deepEqual(p.filters.person, ['Alice']);
  assert.equal(p.filters.since, '2026-01');
  assert.deepEqual(p.filters.is, ['superseded']);
  assert.deepEqual(p.phrases, ['tool calling']);
  assert.deepEqual(p.prefixes, ['retr']);
  assert.deepEqual(p.excludes, ['garden']);
  assert.ok(p.terms.includes('weird'), 'unknown keys are literal text');
  assert.equal(ftsExpression(p), '("tool" OR "calling" OR "weird" OR "key" OR "retr"* OR "tool calling") AND "tool calling" NOT "garden"');
  // Hostile input is quoted token-by-token, so it always forms a valid MATCH expression.
  for (const q of ['"; DROP TABLE x; --', 'NEAR(a b)', 'a AND OR NOT', '*', '"unterminated', 'col:umn^2']) {
    const e = ftsExpression(parseQuery(q));
    if (e) assert.doesNotThrow(() => b.db.prepare('SELECT COUNT(*) FROM fts WHERE fts MATCH ?').get(e), q);
  }
});

test('inline filters work end-to-end and do not leak into ranking text', async () => {
  const r = await b.search.search('project:nexus type:decision retries');
  assert.deepEqual(r.hits.map((h) => h.ref), [ids.loop.id]);
  assert.equal((await b.search.search('type:fact tomato')).hits[0].ref, ids.tomato.id);
  assert.equal((await b.search.search('type:decision tomato')).hits.length, 0);
  assert.equal((await b.search.search('"final chunk"')).hits[0].ref, ids.bug.id, 'phrase');
  assert.equal((await b.search.search('"chunk final"')).hits.length, 0, 'phrase order matters');
  assert.equal((await b.search.search('tomat*')).hits[0].ref, ids.tomato.id, 'prefix');
  assert.ok(!(await b.search.search('compost -anaerobic')).hits.some((h) => h.ref === ids.compost.id), 'exclude');
});

test('highlights cover matched words in the snippet', () => {
  const { snippet, highlights } = makeSnippet('The streaming parser dropped the final chunk when closing.', ['stream', 'chunk']);
  assert.deepEqual(highlights.map(([a, e]) => snippet.slice(a, e)), ['streaming', 'chunk']);
});

test('pagination returns stable pages and total', async () => {
  for (let i = 0; i < 25; i++) add({ type: 'fact', title: `Zebra fact ${i}`, content: `Zebra stripes fact number ${i}.` });
  const p1 = await b.search.search('zebra', { limit: 10 });
  const p2 = await b.search.search('zebra', { limit: 10, offset: 10 });
  assert.equal(p1.total, 25);
  assert.equal(p1.hits.length, 10); assert.equal(p2.hits.length, 10);
  assert.equal(new Set([...p1.hits, ...p2.hits].map((h) => h.ref)).size, 20);
});

test('exact title outranks partial body matches; aliases are a signal', async () => {
  const t = add({ type: 'technical', title: 'Rate limiter', content: 'Token bucket per client.' });
  add({ type: 'note', title: 'Misc', content: 'The rate of requests and the limiter of retries are related to many things like rate limiter tuning rate limiter.' });
  assert.equal((await b.search.search('rate limiter')).hits[0].ref, t.id);
  const k8s = add({ type: 'concept', title: 'Kubernetes', aliases: ['k8s'], content: 'Container orchestration.' });
  const r = await b.search.search('k8s deployment');
  assert.equal(r.hits[0].ref, k8s.id);
  assert.equal(r.hits[0].signals.alias, 1);
  assert.equal(r.entities[0].via, 'alias');
});

test('durable knowledge keeps its rank as it ages; transient records decay', async () => {
  const old = '2020-01-01T00:00:00.000Z';
  const d = add({ type: 'decision', title: 'Database engine choice ancient', content: 'We use SQLite for the vault index.' });
  const o = add({ type: 'observation', title: 'Database engine observation ancient', content: 'We use SQLite for the vault index.' });
  for (const id of [d.id, o.id]) { const p = b.neurons.pathOf(id); b.vault.write(p, b.vault.read(p).replace(/updated: .*/, `updated: ${old}`)); }
  b.indexer.scan();
  const r = await b.search.search('database engine sqlite vault index ancient');
  const hd = r.hits.find((h) => h.ref === d.id)!, ho = r.hits.find((h) => h.ref === o.id)!;
  assert.ok(hd.signals.recency >= 0.8, 'decision does not fade');
  assert.ok(ho.signals.recency < 0.01, 'observation decays');
  assert.ok(hd.score > ho.score);
});

test('contradictions are surfaced on both sides, not silently resolved', async () => {
  const a = add({ type: 'fact', title: 'Office opens at 8', content: 'The office opens at 8am.' });
  const c = add({ type: 'fact', title: 'Office opens at 9', content: 'The office opens at 9am.' });
  b.neurons.link(a.id, 'contradicts', c.id, USER);
  const r = await b.search.search('office opens');
  for (const id of [a.id, c.id]) assert.ok(r.hits.find((h) => h.ref === id)!.conflicts?.length, id);
});

test('archived only on request; proposed labelled unconfirmed', async () => {
  const x = add({ type: 'fact', title: 'Quokka smile archived', content: 'Quokkas look like they smile.' });
  b.neurons.update(x.id, { status: 'archived' }, USER);
  assert.equal((await b.search.search('quokka smile')).hits.length, 0);
  assert.equal((await b.search.search('quokka smile is:archived')).hits[0].ref, x.id);
  const p = add({ type: 'fact', title: 'Axolotl claim', content: 'Axolotls might be neotenic.', status: 'proposed' });
  const r = await b.search.search('axolotl neotenic', { includeProposed: true });
  assert.equal(r.hits[0].ref, p.id); assert.equal(r.hits[0].unconfirmed, true);
});

test('cache: repeated query is served from cache and invalidated by any index change', async () => {
  const s = new Search(b.db, b.graph, b.vault.settings().ranking);
  const q1 = await s.search('tomato sun'); assert.equal(q1.cached, false);
  const q2 = await s.search('tomato sun'); assert.equal(q2.cached, true);
  add({ type: 'fact', title: 'Tomato sun hours update', content: 'Tomatoes want 8 hours of sun.' });
  const q3 = await s.search('tomato sun'); assert.equal(q3.cached, false);
  assert.ok(q3.hits.length > q1.hits.length);
});

test('modular retrievers: keyword mode and disabling entity retriever', async () => {
  const k = await b.search.search('Alice Moreno', { mode: 'keyword' });
  assert.equal(k.semantic, 'disabled');
  const noEnt = await b.search.search('Alice Moreno', { disable: ['entity'] });
  assert.equal(noEnt.entities.length, 0);
});

test('semantic retriever failure degrades to keyword results instead of failing', async () => {
  const broken: EmbeddingProvider = { model: 'broken', calibration: { floor: 0, high: 1 }, async embed() { throw new Error('runtime down'); } };
  const s = new Search(b.db, b.graph, b.vault.settings().ranking, new EmbeddingIndex(b.db, broken));
  const r = await s.search('tomato sun');
  assert.equal(r.semantic, 'error');
  assert.match(r.semanticError!, /runtime down/);
  assert.ok(r.hits.length > 0);
});

test('embedding sync: cancellation, failure recovery, resume', async () => {
  let calls = 0;
  const flaky: EmbeddingProvider = { model: 'flaky', calibration: { floor: 0, high: 1 }, async embed(t) { calls++; if (calls === 2) throw new Error('blip'); return t.map(() => new Float32Array([1, 0])); } };
  const idx = new EmbeddingIndex(b.db, flaky);
  const ac = new AbortController(); ac.abort();
  assert.equal((await idx.sync({ signal: ac.signal })).phase, 'cancelled');
  const r1 = await idx.sync({ batch: 5 });
  assert.equal(r1.phase, 'done'); assert.equal(r1.failed, 5); assert.match(r1.error!, /blip/);
  const r2 = await idx.sync({ batch: 5 });
  assert.equal(r2.embedded, 5, 'resume embeds only what failed');
  const dead: EmbeddingProvider = { model: 'dead', calibration: { floor: 0, high: 1 }, async embed() { throw new Error('down'); } };
  assert.equal((await new EmbeddingIndex(b.db, dead).sync({ batch: 5, maxFailures: 2 })).phase, 'error', 'stops after consecutive failures');
});

// ---------- Real local model (Ollama). Not mocked. ----------
const models = await discoverModels();
const hasNomic = models.available && models.models.some((m) => m.name === 'nomic-embed-text');
test('REAL semantic search with local nomic-embed-text finds paraphrases with no shared keywords', { skip: hasNomic ? false : 'Ollama/nomic-embed-text not available on this machine' }, async () => {
  const s2 = freshBrain('sem');
  const car = s2.neurons.create({ type: 'fact', title: 'Vehicle servicing', content: 'Take the automobile to the mechanic every 15,000 km for an oil change.' }, USER);
  s2.neurons.create({ type: 'fact', title: 'Sourdough', content: 'Feed the starter with flour and water daily.' }, USER);
  s2.neurons.create({ type: 'fact', title: 'Reef ecology', content: 'Coral bleaching happens when sea temperature rises.' }, USER);
  const idx = new EmbeddingIndex(s2.db, makeProvider({ provider: 'ollama', model: 'nomic-embed-text' })!);
  const p = await idx.sync();
  assert.equal(p.phase, 'done');
  assert.equal(idx.coverage().embedded, idx.coverage().total);
  const s = new Search(s2.db, s2.graph, s2.vault.settings().ranking, idx);
  assert.equal((await s2.search.search('when should my car get maintenance')).hits.filter((h) => h.ref === car.id).length, 0, 'keyword-only cannot find it');
  const r = await s.search('when should my car get maintenance');
  assert.equal(r.semantic, 'active');
  assert.equal(r.hits[0]?.ref, car.id);
  assert.ok(r.hits[0].signals.semantic > 0 && r.hits[0].signals.lexical === 0);
  assert.equal((await s.search('quantum chromodynamics lattice gauge')).hits.length, 0, 'unrelated query still returns nothing');
  // Model replacement: a second real model embeds under its own key; the vault is untouched.
  if (models.models.some((m) => m.name === 'all-minilm')) {
    const mini = new EmbeddingIndex(s2.db, makeProvider({ provider: 'ollama', model: 'all-minilm' })!);
    const pm = await mini.sync();
    assert.equal(pm.embedded, idx.coverage().total);
    assert.equal(mini.prune() > 0, true, 'old model vectors can be pruned after migration');
    assert.equal(idx.coverage().embedded, 0);
  }
  s2.close();
});

test('filter-only queries browse matching items newest first; unrelated words still return nothing', async () => {
  const { freshBrain: fb, USER: U } = await import('./helpers.ts');
  const x = fb();
  x.neurons.create({ type: 'decision', title: 'Adopt trunk-based development', content: 'Merge small branches daily.' }, U);
  x.neurons.create({ type: 'lesson', title: 'Pin toolchains', content: 'Builds must be reproducible.' }, U);
  const r = await x.search.search(`type:decision since:${new Date(Date.now() - 864e5).toISOString().slice(0, 10)}`);
  assert.deepEqual(r.hits.map((h: any) => h.title), ['Adopt trunk-based development']);
  assert.match(r.hits[0].why.join(' '), /matches the filters/);
  assert.equal((await x.search.search('type:decision since:2999-01-01')).hits.length, 0);
  assert.equal((await x.search.search('type:decision quantum zebra')).hits.length, 0, 'words still gate relevance');
  x.close();
});
