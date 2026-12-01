import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, USER } from './helpers.ts';
import { goalStates, insights, today, weeklyReview, isoWeek } from '../src/intelligence/intelligence.ts';
import { createHandoff } from '../src/projects/handoff.ts';

const DAY = 864e5;
function setUpdated(b: ReturnType<typeof freshBrain>, id: string, iso: string) { b.db.prepare('UPDATE neurons SET updated = ?, created = ? WHERE id = ?').run(iso, iso, id); }

test('goal momentum comes from linked and same-project activity, with evidence', () => {
  const b = freshBrain();
  b.projects.create({ slug: 'atlas', name: 'Atlas' });
  const moving = b.neurons.create({ type: 'goal', title: 'Ship Atlas 1.0', project: 'atlas' }, USER);
  b.neurons.create({ type: 'decision', title: 'Cut the importer scope', content: 'Only JPEG and HEIC for 1.0.', project: 'atlas' }, USER);
  const stalled = b.neurons.create({ type: 'goal', title: 'Learn Italian' }, USER);
  const old = b.neurons.create({ type: 'event', title: 'Bought a grammar book', links: [{ rel: 'supports', to: stalled.id }] }, USER);
  setUpdated(b, old.id, new Date(Date.now() - 120 * DAY).toISOString());
  const gs = goalStates(b);
  const m = gs.find((g) => g.id === moving.id)!, s = gs.find((g) => g.id === stalled.id)!;
  assert.equal(m.state, 'moving'); assert.ok(m.evidence.some((e) => e.title === 'Cut the importer scope'));
  assert.equal(s.state, 'stalled'); assert.equal(s.evidence[0].ref, old.id);
  const ins = insights(b);
  assert.ok(ins.some((i) => i.kind === 'stalled_goal' && i.evidence.some((e) => e.ref === stalled.id)));
  b.close();
});

test('insights: recurring problems, unsolved problems, decisions without rationale — each with evidence', () => {
  const b = freshBrain();
  const ps = ['Flaky upload test', 'Upload times out on 3G', 'Upload retries duplicate files'].map((t) => b.neurons.create({ type: 'problem', title: t, tags: ['uploads'] }, USER));
  const solved = b.neurons.create({ type: 'problem', title: 'Login loop on Safari' }, USER);
  const fix = b.neurons.create({ type: 'solution', title: 'Set SameSite=Lax on the session cookie', links: [{ rel: 'solves', to: solved.id }] }, USER);
  for (const p of [...ps, solved]) setUpdated(b, p.id, new Date(Date.now() - 20 * DAY).toISOString());
  b.neurons.create({ type: 'decision', title: 'Use Postgres' }, USER);
  const ins = insights(b);
  const rec = ins.find((i) => i.kind === 'recurring_problem')!;
  assert.match(rec.message, /3 problems .*tag uploads/); assert.equal(rec.evidence.length, 3);
  const open = ins.filter((i) => i.kind === 'open_problem').map((i) => i.evidence[0].ref);
  assert.ok(ps.every((p) => open.includes(p.id)) && !open.includes(solved.id), 'solved problem is not flagged');
  assert.ok(ins.some((i) => i.kind === 'decision_without_rationale' && i.message.includes('Use Postgres')));
  void fix; b.close();
});

test('today: next actions from handoffs and tasks across projects, highest priority first', async () => {
  const b = freshBrain();
  b.projects.create({ slug: 'atlas', name: 'Atlas' });
  b.projects.create({ slug: 'walker', name: 'Walker' });
  b.projects.updateTask('walker', { add: 'Tune CPG weights' });
  createHandoff(b, { project: 'atlas', agent: 'codex', objective: 'Thumbnail cache', completed: ['Reproduced'], unfinished: [], blockers: ['Need a 200k-photo test library'], next_actions: ['Write eviction tests'] });
  const t = await today(b);
  assert.equal(t.next_actions[0].action, 'Resolve blocker: Need a 200k-photo test library');
  assert.ok(t.next_actions.some((n) => n.project === 'walker' && n.action === 'Tune CPG weights' && n.evidence[0].includes('TASKS.md')));
  assert.ok(t.next_actions.every((n) => n.reason && n.evidence.length));
  b.close();
});

test('weekly review: written to reviews/<year>-W<nn>.md with linked evidence; never overwrites a review you edited', async () => {
  const b = freshBrain();
  b.projects.create({ slug: 'atlas', name: 'Atlas' });
  b.neurons.create({ type: 'decision', title: 'Adopt LRU eviction', content: 'Bounded memory.', project: 'atlas' }, USER);
  b.neurons.create({ type: 'lesson', title: 'Benchmark with real libraries', content: 'Bugs appear at scale.' }, USER);
  b.projects.updateTask('atlas', { add: 'Implement eviction' });
  b.projects.updateTask('atlas', { match: 'Implement eviction', done: true });
  const r = await weeklyReview(b);
  const w = isoWeek(new Date());
  assert.equal(r.path, `reviews/${w.year}-W${String(w.week).padStart(2, '0')}.md`);
  assert.ok(r.written);
  assert.match(r.body, /\[\[Adopt LRU eviction\]\] _\(atlas\)_/);
  assert.match(r.body, /Benchmark with real libraries/);
  assert.match(r.body, /Implement eviction _\(atlas, \d{4}-\d{2}-\d{2}\)_/);
  assert.deepEqual([r.stats.decisions, r.stats.lessons, r.stats.completed_tasks], [1, 1, 1]);
  assert.ok((await b.search.search('weekly review')).hits.some((h: any) => h.path === r.path), 'indexed and searchable');
  // Regenerating an untouched review updates it; an edited one is left alone.
  assert.ok((await weeklyReview(b)).written);
  b.vault.write(r.path, b.vault.read(r.path).replace('## Notes\n\n- ', '## Notes\n\n- Great week, focus on eviction.'));
  const again = await weeklyReview(b);
  assert.equal(again.written, false); assert.equal(again.edited, true);
  assert.match(b.vault.read(r.path), /Great week/);
  b.close();
});

test('ISO weeks: Monday start, year boundary', () => {
  assert.deepEqual((({ year, week }) => ({ year, week }))(isoWeek(new Date(2026, 0, 1))), { year: 2026, week: 1 });
  assert.deepEqual((({ year, week }) => ({ year, week }))(isoWeek(new Date(2027, 0, 1))), { year: 2026, week: 53 });
  assert.equal(isoWeek(new Date(2026, 11, 3)).start.getUTCDay(), 1);
});
