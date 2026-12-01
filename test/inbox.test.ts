import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, USER } from './helpers.ts';
import { extractCandidates } from '../src/inbox/extract.ts';

test('rule extraction finds candidates with line provenance and ignores code', () => {
  const c = extractCandidates(['# Notes', 'Decision: use Postgres for the ledger service', 'random text', 'I prefer tabs over spaces in Go code', '```', 'Decision: inside code fence', '```', '- [ ] write migration tests', 'Lesson learned: always pin the toolchain'].join('\n'));
  assert.deepEqual(c.map((x) => [x.type, x.line]), [['decision', 2], ['preference', 4], ['task', 8], ['lesson', 9]]);
});

test('raw inbox processing preserves originals and creates reviewable proposals only', () => {
  const b = freshBrain();
  b.vault.write('inbox/raw/meeting.md', 'Decision: ship the beta on Friday\nGoal: reach 100 beta users');
  const before = b.neurons.list().length;
  const r = b.inbox.processRaw();
  assert.deepEqual(r, { files: 1, proposals: 2, skipped_duplicates: 0 });
  assert.equal(b.neurons.list().length, before, 'nothing persisted without approval');
  assert.ok(b.vault.listFiles('archive/imported').some((f) => f.path.endsWith('meeting.md')));
  const ps = b.inbox.list();
  assert.equal(ps.length, 2);
  assert.match(ps[0].neuron!.source_ref!, /meeting\.md:1$/);
  b.close();
});

test('approve creates an active neuron with original provenance; reject archives', () => {
  const b = freshBrain();
  const p1 = b.inbox.propose({ kind: 'neuron', title: 'Likes espresso', neuron: { type: 'preference', title: 'Likes espresso', content: 'Prefers espresso over drip.', confidence: 0.6 } }, { by: 'agent', agent: 'codex' });
  const p2 = b.inbox.propose({ kind: 'neuron', title: 'Wrong', neuron: { type: 'fact', title: 'Wrong' } }, { by: 'agent', agent: 'codex' });
  const n: any = b.inbox.approve(p1.id, { title: 'Likes espresso a lot' });
  assert.equal(n.title, 'Likes espresso a lot');
  assert.equal(n.status, 'active');
  assert.equal(n.provenance[0].agent, 'codex');
  b.inbox.reject(p2.id, 'incorrect');
  assert.equal(b.inbox.list().length, 0);
  assert.ok(b.vault.exists(`archive/proposals/${p2.id}.md`));
  assert.match(b.vault.read(`archive/proposals/${p2.id}.md`), /status: rejected/);
  b.close();
});

test('duplicates and conflicts are surfaced on proposals', () => {
  const b = freshBrain();
  const e = b.neurons.create({ type: 'fact', title: 'Office address', content: 'The office is at 12 Harbour Street, second floor.', entity: 'office' }, USER);
  const dup = b.inbox.propose({ kind: 'neuron', title: 'Office address', neuron: { type: 'fact', title: 'Office address', content: 'The office is at 12 Harbour Street, second floor.' } }, { by: 'rule' });
  assert.equal(dup.duplicates?.[0].id, e.id);
  const con = b.inbox.propose({ kind: 'neuron', title: 'Office address', neuron: { type: 'fact', title: 'Office address', content: 'The office moved to 4 Mill Lane.' } }, { by: 'rule' });
  assert.equal(con.conflicts?.[0].id, e.id);
  b.close();
});

test('consolidation proposes a merge that supersedes originals and keeps all provenance', () => {
  const b = freshBrain();
  const a = b.neurons.create({ type: 'technical', title: 'Cache layer design', content: 'The cache layer uses an LRU with a 10 minute TTL for API responses.' }, { by: 'agent', agent: 'a1' });
  const c = b.neurons.create({ type: 'technical', title: 'Cache layer design notes', content: 'The cache layer uses an LRU with a 10 minute TTL for API responses and metrics.' }, { by: 'agent', agent: 'a2' });
  assert.equal(b.inbox.suggestConsolidation(), 1);
  const p = b.inbox.list()[0];
  assert.equal(p.kind, 'merge');
  const merged: any = b.inbox.approve(p.id);
  assert.equal(b.neurons.get(a.id).status, 'superseded');
  assert.equal(b.neurons.get(c.id).superseded_by, merged.id);
  const agents = b.neurons.get(merged.id).provenance.map((x: any) => x.agent);
  assert.ok(agents.includes('a1') && agents.includes('a2'));
  assert.ok(b.graph.edgesOf(merged.id).filter((e) => e.rel === 'derived_from').length === 2);
  b.close();
});
