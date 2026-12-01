import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, USER } from './helpers.ts';
import { EmbeddingIndex, makeProvider, normalize, type EmbeddingProvider } from '../src/search/embeddings.ts';
import { Search } from '../src/search/search.ts';

/**
 * PLUMBING TEST ONLY: a deterministic stub that maps a few concept words to fixed axes.
 * It verifies caching, model switching and score fusion; it says nothing about real embedding quality.
 */
const CONCEPTS: Record<string, number> = { car: 0, automobile: 0, vehicle: 0, ocean: 1, sea: 1, marine: 1 };
const stub = (model: string): EmbeddingProvider => ({
  model, calibration: { floor: 0.2, high: 0.9 }, async embed(texts) {
    return texts.map((t) => { const v = new Float32Array(4); for (const w of t.toLowerCase().split(/\W+/)) if (w in CONCEPTS) v[CONCEPTS[w]] += 1; v[3] = 0.05; return normalize(v); });
  },
});

test('semantic signal retrieves a memory with no keyword overlap (stub provider)', async () => {
  const b = freshBrain('emb');
  const n = b.neurons.create({ type: 'fact', title: 'Automobile maintenance interval', content: 'Service every 15k km.' }, USER);
  b.neurons.create({ type: 'fact', title: 'Marine biology notes', content: 'Coral reefs.' }, USER);
  const idx = new EmbeddingIndex(b.db, stub('stub:v1'));
  const total = (b.db.prepare('SELECT COUNT(*) c FROM fts').get() as any).c;
  const progress: number[] = [];
  const first = await idx.sync({ batch: 2, onProgress: (p) => progress.push(p.done) });
  assert.equal(first.phase, 'done');
  assert.equal(first.embedded, total);
  assert.ok(progress.length > 2 && progress[progress.length - 1] === total, 'progress reported per batch');
  assert.equal((await idx.sync()).embedded, 0, 'unchanged items are not re-embedded');
  const s = new Search(b.db, b.graph, b.vault.settings().ranking, idx);
  const r = await s.search('car');
  assert.equal(r.semantic, 'active');
  assert.equal(r.hits[0]?.ref, n.id);
  assert.equal(r.hits[0].signals.lexical, 0);
  // Keyword-only engine cannot find it — the test documents the difference honestly.
  assert.equal((await b.search.search('car')).hits.length, 0);
  // Switching models keeps the vault untouched and embeds again under the new model key.
  const idx2 = new EmbeddingIndex(b.db, stub('stub:v2'));
  assert.ok((await idx2.sync()).embedded > 0);
  b.close();
});

test('embedding provider refuses non-local endpoints; none = disabled', () => {
  assert.equal(makeProvider({ provider: 'none' }), null);
  assert.throws(() => makeProvider({ provider: 'ollama', endpoint: 'https://api.example.com' }), /must be local/);
  assert.ok(makeProvider({ provider: 'ollama', model: 'nomic-embed-text' }));
});
