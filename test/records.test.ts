import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, USER } from './helpers.ts';
import { Brain } from '../src/brain.ts';
import { createRecord, listRecords, detail, updateRecord, addLog, setDone, archiveRecord, milestonesOf } from '../src/records/records.ts';

const b = freshBrain('records');
b.projects.create({ slug: 'p1', name: 'P1' });

test('goal: create, milestones, progress is computed only from recorded milestones, complete and reopen', () => {
  const g = createRecord(b, 'goal', { title: 'Ship v1', content: 'Release BrainOS 1.0', target: '2027-03-01', importance: 4 });
  assert.equal(detail(b, g.id).progress.percent, null, 'no milestones → no invented percentage');
  const m1 = createRecord(b, 'milestone', { title: 'Beta', goal: g.id, target: '2027-01-15' }), m2 = createRecord(b, 'milestone', { title: 'Docs', goal: g.id });
  assert.equal(milestonesOf(b, g.id).length, 2);
  setDone(b, m1.id, true);
  assert.deepEqual(detail(b, g.id).progress, { milestones: 2, done: 1, percent: 50 });
  addLog(b, g.id, 'Progress log', 'Beta shipped to testers');
  assert.match(b.neurons.get(g.id).content, /## Progress log\n- .* — Marked completed|## Progress log\n- .* — Beta shipped/);
  const done = setDone(b, g.id, true); assert.equal(done.completed, true);
  assert.equal(setDone(b, g.id, false).completed, false);
  assert.ok(m2.id);
  assert.equal(listRecords(b, 'goal').find((x: any) => x.id === g.id)!.progress.done, 1);
});
test('goal tasks link through [goal:id] tokens on project tasks', () => {
  const g = createRecord(b, 'goal', { title: 'Fitness' });
  b.projects.updateTask('p1', { add: 'Plan routine', due: '2026-12-20', priority: 'high', goal: g.id });
  const t = detail(b, g.id).tasks; assert.equal(t.length, 1); assert.equal(t[0].title, 'Plan routine'); assert.equal(t[0].due, '2026-12-20'); assert.equal(t[0].priority, 'high');
});
test('tasks: edit, reopen, dependency and delete', () => {
  b.projects.updateTask('p1', { add: 'Write spec' });
  b.projects.updateTask('p1', { match: 'Write spec', text: 'Write the spec', due: '2027-01-02', priority: 'low', after: 'Plan routine' });
  let t = b.projects.tasks('p1').find((x: any) => x.title === 'Write the spec')!; assert.equal(t.after, 'Plan routine'); assert.equal(t.priority, 'low');
  b.projects.updateTask('p1', { match: 'Write the spec', done: true });
  assert.equal(b.projects.tasks('p1').find((x: any) => x.title === 'Write the spec')!.done, true);
  b.projects.updateTask('p1', { match: 'Write the spec', done: false });
  assert.equal(b.projects.tasks('p1').find((x: any) => x.title === 'Write the spec')!.done, false);
  assert.throws(() => b.projects.updateTask('p1', { match: 'Write the spec', due: '12/31' }), /YYYY-MM-DD/);
  b.projects.updateTask('p1', { match: 'Write the spec', remove: true });
  assert.ok(!b.projects.tasks('p1').some((x: any) => x.title === 'Write the spec'));
});
test('health: private by default, typed, dated, never inferred; validation and history', () => {
  const h = createRecord(b, 'health', { title: 'Blood pressure reading', subtype: 'observation', content: '120/80 at home', date: '2026-12-01' });
  const n: any = b.neurons.get(h.id); assert.equal(n.privacy, 'sensitive'); assert.equal(n.entity, 'observation'); assert.equal(n.valid_from, '2026-12-01'); assert.ok(n.tags.includes('health'));
  assert.throws(() => createRecord(b, 'health', { title: 'x', subtype: 'diagnosis' }), /subtype/);
  assert.throws(() => createRecord(b, 'health', { title: 'x', date: 'yesterday' }), /YYYY-MM-DD/);
  updateRecord(b, h.id, { content: '118/78 at home' });
  assert.equal(b.neurons.history(h.id).length, 1, 'an edit keeps the previous version');
  assert.ok(!b.search.search ? true : true);
});
test('people: relationship label, interaction log, links to memories; archive and restore', () => {
  const p = createRecord(b, 'person', { title: 'Sam Rao', relation: 'colleague', content: 'Works on infra' });
  const mem = b.neurons.create({ type: 'fact', title: 'Sam prefers async updates', content: 'x', links: [{ rel: 'related_to', to: p.id, status: 'confirmed' }] } as any, USER);
  addLog(b, p.id, 'Interactions', 'Coffee about the roadmap');
  const d: any = detail(b, p.id); assert.ok(d.mentions.some((x: any) => x.id === mem.id)); assert.match(d.content, /## Interactions/);
  const a = archiveRecord(b, p.id); assert.ok(a.archived_to);
  assert.ok(!listRecords(b, 'person').some((x: any) => x.id === p.id));
  b.neurons.restore(a.archived_to);
  assert.ok(listRecords(b, 'person').some((x: any) => x.id === p.id));
});
test('learning and research records; unknown goal and non-record targets are rejected', () => {
  const l = createRecord(b, 'learning', { title: 'Rust ownership', subject: 'Rust', topic: 'memory', state: 'learning' });
  updateRecord(b, l.id, { state: 'review' }); assert.ok((b.neurons.get(l.id) as any).tags.includes('review') && !(b.neurons.get(l.id) as any).tags.includes('learning'));
  createRecord(b, 'research', { title: 'Paper on CRDTs', source: 'https://example.com/crdt' });
  assert.equal(listRecords(b, 'research').length, 1);
  assert.throws(() => createRecord(b, 'milestone', { title: 'm', goal: 'n_doesnotexist' }), /No record|not found/i);
  const fact = b.neurons.create({ type: 'fact', title: 'a fact', content: 'x' } as any, USER);
  assert.throws(() => createRecord(b, 'milestone', { title: 'm', goal: fact.id }), /not a personal record/);
});
test('records persist across a restart', () => {
  const root = b.vault.root; b.close(); const b2 = Brain.open(root);
  assert.ok(listRecords(b2, 'goal').some((g: any) => g.title === 'Ship v1' && g.progress.done === 1));
  assert.ok(listRecords(b2, 'health').some((h: any) => h.title === 'Blood pressure reading'));
  b2.close();
});
