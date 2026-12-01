import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { freshBrain, USER } from './helpers.ts';
import { Brain } from '../src/brain.ts';
import { indexDir } from '../src/vault/home.ts';

test('create/get/update keeps metadata, provenance and history', () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'decision', title: 'Use WAL mode', content: 'SQLite WAL mode for concurrency.', tags: ['db'], confidence: 0.9, importance: 4,
    source: 'meeting 2026-11-30', valid_to: '2027-12-31' }, USER);
  assert.match(n.id, /^n_[0-9a-z]{20}$/);
  const got = b.neurons.get(n.id);
  for (const k of ['type', 'title', 'content', 'confidence', 'importance', 'source', 'valid_to'] as const) assert.deepEqual(got[k], n[k]);
  assert.equal(got.provenance[0].by, 'user');
  const u = b.neurons.update(n.id, { content: 'SQLite WAL mode for concurrent readers.' }, { by: 'agent', agent: 'codex' });
  assert.equal(u.provenance.length, 2);
  assert.equal(u.provenance[1].agent, 'codex');
  const h = b.neurons.history(n.id);
  assert.equal(h.length, 1);
  assert.match(b.neurons.readVersion(n.id, h[0].at), /for concurrency\./);
  b.close();
});

test('validation rejects bad fields with field-level messages', () => {
  const b = freshBrain();
  assert.throws(() => b.neurons.create({ type: 'Bad Type', title: 'x' }, USER), /type/);
  assert.throws(() => b.neurons.create({ type: 'fact', title: '' }, USER), /title/);
  assert.throws(() => b.neurons.create({ type: 'fact', title: 'x', confidence: 2 }, USER), /confidence/);
  assert.throws(() => b.neurons.create({ type: 'fact', title: 'x', importance: 9 }, USER), /importance/);
  assert.throws(() => b.neurons.create({ type: 'fact', title: 'x', project: 'missing' }, USER), /Project not found/);
  assert.throws(() => b.neurons.create({ type: 'fact', title: 'x', links: [{ rel: 'related_to', to: 'n_doesnotexist0000000' }] }, USER), /not found/);
  b.close();
});

test('custom types are accepted (open type system)', () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'recipe', title: 'Sourdough starter ratio', content: '1:1:1 flour, water, starter.' }, USER);
  assert.match(b.neurons.pathOf(n.id), /^brain\/neurons\/recipe\//);
  b.close();
});

test('optimistic concurrency rejects stale writes', () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'fact', title: 'Counter' }, USER);
  b.neurons.update(n.id, { content: 'v2' }, USER, n.updated);
  assert.throws(() => b.neurons.update(n.id, { content: 'v3' }, USER, n.updated), /changed since/);
  b.close();
});

test('links: typed, navigable both ways, unlinkable; supersede preserves history', () => {
  const b = freshBrain();
  const a = b.neurons.create({ type: 'problem', title: 'Slow startup' }, USER);
  const s = b.neurons.create({ type: 'solution', title: 'Lazy-load plugins' }, USER);
  b.neurons.link(s.id, 'solves', a.id, USER);
  const ea = b.graph.edgesOf(a.id);
  assert.deepEqual(ea.map((e) => [e.src, e.rel, e.dst]), [[s.id, 'solves', a.id]]);
  const nb = b.graph.neighborhood(a.id, 1);
  assert.deepEqual(nb.nodes.map((n) => n.id).sort(), [a.id, s.id].sort());
  b.neurons.unlink(s.id, 'solves', a.id, USER);
  assert.equal(b.graph.edgesOf(a.id).length, 0);
  const s2 = b.neurons.create({ type: 'solution', title: 'Precompile plugins' }, USER);
  b.neurons.supersede(s.id, s2.id, USER);
  assert.equal(b.neurons.get(s.id).status, 'superseded');
  assert.equal(b.neurons.get(s.id).superseded_by, s2.id);
  assert.ok(b.graph.edgesOf(s2.id).some((e) => e.rel === 'supersedes' && e.dst === s.id));
  b.close();
});

test('wikilinks in content resolve to neurons by title', () => {
  const b = freshBrain();
  const t = b.neurons.create({ type: 'concept', title: 'Backpressure' }, USER);
  const n = b.neurons.create({ type: 'lesson', title: 'Queues need limits', content: 'Unbounded queues hide [[Backpressure]] problems.' }, USER);
  assert.ok(b.graph.edgesOf(n.id).some((e) => e.dst === t.id && e.rel === 'references'));
  b.close();
});

test('editing a Markdown file outside the app refreshes the index', async () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'fact', title: 'Original title', content: 'alpha' }, USER);
  const abs = join(b.vault.root, b.neurons.pathOf(n.id));
  writeFileSync(abs, readFileSync(abs, 'utf8').replace('alpha', 'platypus venom is unusual'));
  const st = b.indexer.scan();
  assert.equal(st.indexed, 1);
  assert.equal((await b.search.search('platypus venom')).hits[0]?.ref, n.id);
  b.close();
});

test('rebuilding the index from scratch preserves all knowledge', async () => {
  const b = freshBrain();
  const ids = Array.from({ length: 25 }, (_, i) => b.neurons.create({ type: 'fact', title: `Fact number ${i} about item${i}`, content: `content ${i}` }, USER).id);
  b.neurons.link(ids[0], 'related_to', ids[1], USER);
  const root = b.vault.root, vid = b.vault.meta.vault_id;
  const before = b.graph.stats();
  b.close();
  for (const f of readdirSync(indexDir(vid))) rmSync(join(indexDir(vid), f));
  const b2 = Brain.open(root);
  assert.deepEqual(b2.graph.stats(), before);
  assert.equal((await b2.search.search('item17')).hits[0]?.ref, ids[17]);
  b2.close();
});

test('archive moves the file to archive/deleted (soft delete) and removes it from search', async () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'fact', title: 'Ephemeral walrus fact' }, USER);
  const to = b.neurons.archive(n.id);
  assert.match(to, /^archive\/deleted\//);
  assert.ok(b.vault.exists(to));
  assert.equal((await b.search.search('walrus')).hits.length, 0);
  b.close();
});
