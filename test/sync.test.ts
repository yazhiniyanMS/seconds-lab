import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TMP, freshBrain, USER } from './helpers.ts';
import { Brain } from '../src/brain.ts';
import { findConflicts, resolveConflict, detectConflictName, lineDiff } from '../src/sync/sync.ts';
import { indexDir } from '../src/vault/home.ts';

/** Simulate a folder-sync tool: copy changed source files from one device's vault to another's. */
function syncFiles(from: string, to: string) { cpSync(from, to, { recursive: true, force: true }); }

test('conflict filename patterns', () => {
  assert.deepEqual(detectConflictName('note.sync-conflict-20261201-101500-ABCDEF1.md'), { tool: 'syncthing', original: 'note.md' });
  assert.deepEqual(detectConflictName("note (Ana's conflicted copy 2026-12-01).md"), { tool: 'dropbox', original: 'note.md' });
  assert.deepEqual(detectConflictName('note 2.md'), { tool: 'icloud', original: 'note.md' });
  assert.equal(detectConflictName('note.md'), null);
});

test('two devices: each keeps its own index, receives synced files, rebuilds, and sees the same knowledge', async () => {
  const devA = freshBrain('devA');
  const n = devA.neurons.create({ type: 'fact', title: 'Synced capybara fact', content: 'Capybaras are the largest rodents.' }, USER);
  const vaultB = join(TMP, 'devB-vault');
  devA.close();
  syncFiles(devA.vault.root, vaultB);
  // Device B: separate app home => separate device id and index.
  const homeA = process.env.BRAINOS_HOME;
  process.env.BRAINOS_HOME = join(TMP, 'home-devB');
  const devB = Brain.open(vaultB);
  assert.notEqual(devB.device.device_id, (await import('yaml')).parse(readFileSync(join(homeA!, 'device.yaml'), 'utf8')).device_id);
  assert.equal((await devB.search.search('capybara rodents')).hits[0]?.ref, n.id);
  // B edits; A receives the change and its incremental index picks it up.
  devB.neurons.update(n.id, { content: 'Capybaras are the largest living rodents; they swim well.' }, USER);
  devB.close();
  process.env.BRAINOS_HOME = homeA;
  syncFiles(vaultB, devA.vault.root);
  const a2 = Brain.open(devA.vault.root);
  assert.equal((await a2.search.search('capybara swim')).hits[0]?.ref, n.id);
  assert.ok(!readdirSync(a2.vault.root).some((f) => f.endsWith('.db')), 'no database inside the synced vault');
  a2.close();
});

test('concurrent edits on two devices produce a detectable conflict; resolution never loses data', () => {
  const b = freshBrain('conf');
  const n = b.neurons.create({ type: 'decision', title: 'Release cadence', content: 'Release every two weeks.' }, USER);
  const rel = b.neurons.pathOf(n.id);
  const abs = join(b.vault.root, rel);
  // What Syncthing does when both devices edited the same file:
  const conflictRel = rel.replace(/\.md$/, '.sync-conflict-20261201-101500-DEVB123.md');
  writeFileSync(join(b.vault.root, conflictRel), readFileSync(abs, 'utf8').replace('two weeks', 'month'));
  b.indexer.scan();
  const cs = findConflicts(b);
  assert.equal(cs.length, 1);
  assert.equal(cs[0].original, rel);
  const d = lineDiff(b.vault.read(rel), b.vault.read(conflictRel));
  assert.ok(d.some((x) => x.op === '+' && /month/.test(x.line)) && d.some((x) => x.op === '-' && /two weeks/.test(x.line)));
  const r = resolveConflict(b, conflictRel, 'keep-both', rel);
  assert.equal(findConflicts(b).length, 0);
  assert.equal(r.kept.length, 2);
  for (const a of r.archived) assert.ok(b.vault.exists(a), 'loser archived, not deleted');
  const all = b.neurons.list({ type: 'decision' });
  assert.equal(all.length, 2);
  assert.ok(new Set(all.map((x) => x.id)).size === 2, 'kept copy got a fresh id');
  b.close();
});

test('keep-conflict replaces the original and archives it', () => {
  const b = freshBrain('conf2');
  const n = b.neurons.create({ type: 'fact', title: 'Wifi name', content: 'old-net' }, USER);
  const rel = b.neurons.pathOf(n.id);
  const c = rel.replace(/\.md$/, '.sync-conflict-20261201-101500-X.md');
  writeFileSync(join(b.vault.root, c), readFileSync(join(b.vault.root, rel), 'utf8').replace('old-net', 'new-net'));
  b.indexer.scan();
  const r = resolveConflict(b, c, 'keep-conflict', rel);
  assert.match(b.neurons.get(n.id).content, /new-net/);
  assert.match(readFileSync(join(b.vault.root, r.archived[0]), 'utf8'), /old-net/);
  b.close();
});

test('the same neuron id in two files (manual copy / sync) is reported as a conflict', () => {
  const b = freshBrain('dupe');
  const n = b.neurons.create({ type: 'fact', title: 'Duplicated id' }, USER);
  const rel = b.neurons.pathOf(n.id);
  writeFileSync(join(b.vault.root, 'knowledge', 'copy.md'), readFileSync(join(b.vault.root, rel), 'utf8'));
  b.indexer.scan();
  const cs = findConflicts(b);
  assert.ok(cs.some((x) => x.kind === 'duplicate-id' && x.id === n.id));
  b.close();
});

test('deleting the derived index loses nothing (index is disposable)', async () => {
  const b = freshBrain('idx');
  const n = b.neurons.create({ type: 'fact', title: 'Okapi are related to giraffes' }, USER);
  const root = b.vault.root, vid = b.vault.meta.vault_id;
  b.close();
  rmSync(indexDir(vid), { recursive: true });
  const b2 = Brain.open(root);
  assert.equal((await b2.search.search('okapi giraffe')).hits[0]?.ref, n.id);
  b2.close();
});
