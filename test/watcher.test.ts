import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshBrain } from './helpers.ts';
import { watchVault } from '../src/sync/watcher.ts';

test('file watcher re-indexes a file written by another program', async () => {
  const b = freshBrain('watch');
  let fired = 0;
  const stop = watchVault(b, { debounceMs: 50, onChange: () => fired++ });
  await new Promise((r) => setTimeout(r, 100));
  writeFileSync(join(b.vault.root, 'knowledge', 'external.md'), '# External\nAxolotls regenerate limbs.');
  const t0 = Date.now();
  while (!(await b.search.search('axolotl regenerate')).hits.length && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 50));
  stop();
  assert.equal((await b.search.search('axolotl regenerate')).hits.length, 1);
  assert.ok(fired >= 1);
  b.close();
});
