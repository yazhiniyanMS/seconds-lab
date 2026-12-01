import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, existsSync, utimesSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TMP, freshBrain } from './helpers.ts';
import { Vault } from '../src/vault/vault.ts';
import { safeJoin } from '../src/core/paths.ts';
import { recoverInterruptedWrites } from '../src/core/atomic.ts';
import { parseFrontmatter, serializeFrontmatter } from '../src/core/frontmatter.ts';
import { Brain } from '../src/brain.ts';

test('create, close, reopen: knowledge persists and is searchable', async () => {
  const b = freshBrain();
  const root = b.vault.root;
  const n = b.neurons.create({ type: 'fact', title: 'Persisted fact about zebras', content: 'Zebras have unique stripe patterns.' }, { by: 'user' });
  b.close();
  const b2 = Brain.open(root);
  assert.equal(b2.neurons.get(n.id).title, 'Persisted fact about zebras');
  const r = await b2.search.search('zebra stripes');
  assert.equal(r.hits[0]?.ref, n.id);
  b2.close();
});

test('vault files are plain Markdown readable without the app', () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'decision', title: 'Readable', content: 'Body text' }, { by: 'user' });
  const text = readFileSync(join(b.vault.root, b.neurons.pathOf(n.id)), 'utf8');
  assert.match(text, /^---\nid: n_/);
  assert.match(text, /\ntype: decision\n/);
  assert.match(text, /\nBody text\n$/);
  b.close();
});

test('refuses to create a vault in a non-empty directory or twice', () => {
  const d = join(TMP, 'nonempty');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'x.txt'), 'x');
  assert.throws(() => Vault.create(d), /non-empty/);
  const v = join(TMP, 'twice');
  Vault.create(v);
  assert.throws(() => Vault.create(v), /already exists/);
  assert.throws(() => Vault.open(join(TMP, 'nope')), /No vault/);
});

test('path traversal is rejected', () => {
  const b = freshBrain();
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', 'brain/../../x', 'a\0b']) assert.throws(() => safeJoin(b.vault.root, bad), /PATH|Path|NUL|escapes|Absolute/);
  assert.throws(() => b.vault.read('../../etc/passwd'));
  assert.ok(safeJoin(b.vault.root, 'brain/index.md').endsWith('brain/index.md'));
  b.close();
});

test('interrupted atomic writes are cleaned up on open; target untouched', () => {
  const b = freshBrain();
  const tmp = join(b.vault.root, 'brain', '.brain-tmp-index.md.dead');
  writeFileSync(tmp, 'partial');
  const old = new Date(Date.now() - 3600_000);
  utimesSync(tmp, old, old);
  const removed = recoverInterruptedWrites(b.vault.root);
  assert.deepEqual(removed.map((p) => p.endsWith('.dead')), [true]);
  assert.ok(!existsSync(tmp));
  assert.match(b.vault.read('brain/index.md'), /BrainOS vault/);
  b.close();
});

test('frontmatter round-trips and invalid YAML is reported, not dropped', () => {
  const s = serializeFrontmatter({ id: 'n_1', tags: ['a', 'b'], empty: [], nothing: undefined }, 'Hello');
  const p = parseFrontmatter(s);
  assert.deepEqual(p.data, { id: 'n_1', tags: ['a', 'b'] });
  assert.equal(p.body.trim(), 'Hello');
  const bad = parseFrontmatter('---\nid: [unclosed\n---\nbody');
  assert.ok(bad.error);
});

test('indexer reports invalid frontmatter via health instead of crashing', async () => {
  const b = freshBrain();
  b.vault.write('knowledge/broken.md', '---\ntitle: [oops\n---\n# Broken\ntext');
  const st = b.indexer.scan();
  assert.equal(st.errors.length, 0);
  const { healthReport } = await import('../src/health/health.ts');
  assert.ok(healthReport(b).findings.some((f) => f.check === 'parse-error'));
  b.close();
});
