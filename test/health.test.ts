import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, USER } from './helpers.ts';
import { healthReport } from '../src/health/health.ts';

test('health detects duplicates, conflicts, contradictions, expiry, broken links, orphans, missing provenance — and changes nothing', () => {
  const b = freshBrain();
  const t = 'Deploys happen from the main branch after CI passes on every commit.';
  b.neurons.create({ type: 'fact', title: 'Deploy rule', content: t, entity: 'ci' }, USER);
  b.neurons.create({ type: 'fact', title: 'Deploy rule', content: t + ' Always.', entity: 'ci' }, USER);
  b.neurons.create({ type: 'fact', title: 'Deploy rule', content: 'Deploys are manual on Fridays.', entity: 'ci' }, USER);
  const x = b.neurons.create({ type: 'fact', title: 'Coffee is good', entity: 'x' }, USER);
  const y = b.neurons.create({ type: 'fact', title: 'Coffee is bad', entity: 'x' }, USER);
  b.neurons.link(x.id, 'contradicts', y.id, USER);
  b.neurons.create({ type: 'task', title: 'Renew passport', expires: '2020-01-01', entity: 'me' }, USER);
  b.vault.write('knowledge/links.md', '# Links\nSee [[Nonexistent Page]].');
  b.vault.write('brain/neurons/fact/hand.md', '---\nid: n_handwritten000000000\ntype: fact\ntitle: Hand written lonely fact\n---\nNo provenance here.');
  b.indexer.scan();
  const files = b.vault.listFiles().length;
  const r = healthReport(b);
  const checks = new Set(r.findings.map((f) => f.check));
  for (const c of ['duplicate', 'conflict', 'contradiction', 'expired', 'broken-link', 'orphan', 'no-provenance']) assert.ok(checks.has(c), `missing ${c}: ${[...checks]}`);
  assert.equal(b.vault.listFiles().length, files, 'health is read-only');
  b.close();
});

test('clean vault reports no errors', () => {
  const b = freshBrain();
  const r = healthReport(b);
  assert.equal(r.findings.filter((f) => f.severity === 'error').length, 0);
  b.close();
});
