import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { TMP, freshBrain, USER } from './helpers.ts';
import { backup, restore, exportJsonl } from '../src/backup/backup.ts';
import { Brain } from '../src/brain.ts';

test('backup → restore round-trip is verified and complete', async () => {
  const b = freshBrain('bk');
  b.projects.create({ slug: 'demo', name: 'Demo' });
  const n = b.neurons.create({ type: 'decision', title: 'Backups are tar.gz with manifest', project: 'demo' }, USER);
  const out = join(TMP, 'backups');
  const r = backup(b.vault, out);
  assert.ok(r.files > 10);
  const target = join(TMP, 'restored');
  const rr = restore(r.file, target);
  assert.equal(rr.verified, true);
  const b2 = Brain.open(target);
  assert.equal(b2.neurons.get(n.id).title, n.title);
  assert.equal(b2.vault.meta.vault_id, b.vault.meta.vault_id);
  assert.equal((await b2.search.search('backups manifest')).hits[0]?.ref, n.id);
  b.close(); b2.close();
});

test('restore refuses non-empty targets and detects corruption', () => {
  const b = freshBrain('bk2');
  const r = backup(b.vault, join(TMP, 'backups2'));
  const occupied = join(TMP, 'occupied');
  mkdirSync(occupied, { recursive: true });
  writeFileSync(join(occupied, 'keep.txt'), 'mine');
  assert.throws(() => restore(r.file, occupied), /must be empty/);
  assert.equal(readFileSync(join(occupied, 'keep.txt'), 'utf8'), 'mine');
  // Tamper: rebuild archive with a modified file but the original manifest.
  const x = mkdtempSync(join(TMP, 'tamper-'));
  execFileSync('tar', ['-xzf', r.file, '-C', x]);
  writeFileSync(join(x, 'brain/index.md'), 'tampered');
  const bad = join(TMP, 'tampered.tar.gz');
  execFileSync('tar', ['-czf', bad, '-C', x, '.']);
  assert.throws(() => restore(bad, join(TMP, 'r-bad')), /failed verification/);
  b.close();
});

test('JSONL export contains every neuron with full metadata', () => {
  const b = freshBrain('ex');
  for (let i = 0; i < 5; i++) b.neurons.create({ type: 'fact', title: `Export ${i}`, tags: ['t'] }, USER);
  const f = join(TMP, 'export.jsonl');
  assert.deepEqual(exportJsonl(b, f), { neurons: 5 });
  const rows = readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(rows.every((r) => r.id && r.provenance?.length && r.tags[0] === 't'));
  b.close();
});

test('works offline: no network access is attempted for core operations', async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; throw new Error('offline'); }) as any;
  try {
    const b = freshBrain('off');
    b.projects.create({ slug: 'p', name: 'P' });
    b.neurons.create({ type: 'fact', title: 'Offline fact about lemurs', project: 'p' }, USER);
    await b.search.search('lemurs');
    await b.context.build({ task: 'lemurs', project: 'p', preset: 'deep' });
    b.close();
  } finally { globalThis.fetch = orig; }
  assert.equal(calls, 0);
});
