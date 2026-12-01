import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, seed, USER } from './helpers.ts';
import { estimateTokens } from '../src/core/text.ts';

const b = freshBrain('ctx2');
const ids = seed(b);
const add = (x: any) => b.neurons.create(x, USER);
const constraint = add({ type: 'constraint', title: 'Never call external APIs from the agent loop', content: 'All provider calls go through the adapter layer; no direct HTTP.', project: 'nexus', importance: 5 });
b.vault.write('projects/nexus/TASKS.md', '# Tasks\n\n- [ ] Add retry metrics\n- [x] Fix parser\n');
const dep = add({ type: 'technical', title: 'Backoff schedule', content: 'Exponential backoff 200ms, 400ms, 800ms.', project: 'nexus' });
b.neurons.link(ids.loop.id, 'depends_on', dep.id, USER);
const c1 = add({ type: 'fact', title: 'Retry limit is three', content: 'Agent loop retry limit: three attempts.', project: 'nexus' });
const c2 = add({ type: 'fact', title: 'Retry limit is five', content: 'Agent loop retry limit: five attempts.', project: 'nexus' });
b.neurons.link(c1.id, 'contradicts', c2.id, USER);
const hobby = add({ type: 'fact', title: 'Enjoys bouldering', content: 'Goes bouldering on weekends with friends; tool calling has nothing to do with it.' });
b.indexer.scan();

test('package has interpretation, constraints, unfinished tasks, provenance lines', async () => {
  const p = await b.context.build({ task: 'project:nexus fix agent loop retries', preset: 'balanced' });
  assert.equal(p.interpretation.project, 'nexus');
  assert.ok(p.items.some((i) => i.ref === constraint.id && i.category === 'constraints' && i.tier === 0));
  assert.ok(p.items.some((i) => i.category === 'tasks' && /Add retry metrics/.test(i.text) && !/Fix parser/.test(i.text)));
  assert.match(p.text, /## Query interpretation/);
  assert.match(p.text, /_source: projects\/nexus\/STATUS\.md:\d+-\d+_/);
});

test('contradictions are surfaced explicitly with both sides', async () => {
  const p = await b.context.build({ task: 'agent loop retry limit', project: 'nexus' });
  assert.equal(p.contradictions.length, 1);
  assert.match(p.text, /Contradictions \(unresolved/);
  assert.ok(p.items.filter((i) => i.conflicts?.length).length >= 1);
});

test('graph-aware expansion follows strong relationships and explains them', async () => {
  const p = await b.context.build({ task: 'agent loop retries', project: 'nexus', preset: 'balanced' });
  const it = p.items.find((i) => i.ref === dep.id);
  assert.ok(it, 'dependency pulled in via depends_on');
  assert.equal(it!.category, 'related', 'reached only through the graph (no keyword overlap with the task)');
  assert.ok(it!.why.some((w) => /^depends on ← Agent loop retries/.test(w)), it!.why.join('; '));
  const none = await b.context.build({ task: 'agent loop retries', project: 'nexus', graphDepth: 0, excludeCategories: ['related'] });
  assert.ok(!none.items.some((i) => i.category === 'related'));
});

test('personal memories stay out of technical context', async () => {
  const p = await b.context.build({ task: 'tool calling weekends', project: 'nexus', preset: 'engineering' });
  assert.ok(!p.items.some((i) => i.ref === hobby.id));
  assert.ok(p.omitted.some((o) => o.ref === hobby.id));
});

test('per-category limits and category exclusion', async () => {
  for (let i = 0; i < 20; i++) add({ type: 'technical', title: `Adapter detail ${i}`, content: `Provider adapter tool calling detail ${i}.`, project: 'nexus' });
  const p = await b.context.build({ task: 'provider adapter tool calling', project: 'nexus', budget: 20000, maxNeurons: 5 });
  assert.ok(p.items.filter((i) => i.kind === 'neuron' && i.category !== 'constraints' && i.category !== 'preferences').length <= 5 + 1);
  assert.ok(p.omitted.some((o) => /limit of 5 memories/.test(o.reason)));
  const q = await b.context.build({ task: 'provider adapter tool calling', project: 'nexus', excludeCategories: ['decisions', 'tasks', 'status'] });
  assert.ok(!q.items.some((i) => ['decisions', 'tasks', 'status'].includes(i.category)));
});

test('manual include/exclude by ref; budgets hold for every preset including research', async () => {
  const p = await b.context.build({ task: 'agent loop', project: 'nexus', include: [ids.tomato.id], exclude: [ids.loop.id] });
  assert.ok(p.items.some((i) => i.ref === ids.tomato.id && i.why.includes('added manually')));
  assert.ok(!p.items.some((i) => i.ref === ids.loop.id));
  assert.ok(p.omitted.some((o) => o.ref === ids.loop.id && o.reason === 'removed by user'));
  for (const preset of Object.keys(b.context.presets())) for (const budget of [300, 1200, undefined]) {
    const r = await b.context.build({ task: 'agent loop retries provider', project: 'nexus', preset, budget });
    assert.ok(r.used <= r.budget, `${preset}/${budget}: ${r.used} > ${r.budget}`);
    assert.equal(r.used, estimateTokens(r.text));
  }
});

test('expand returns full item with surrounding chunks', () => {
  b.vault.write('manuals/ai/retries.md', '# Retries\n\n## Policy\nThree attempts.\n\n## Backoff\nExponential.\n\n## Metrics\nCount retries.\n');
  b.indexer.scan();
  const ref = (b.db.prepare(`SELECT ref FROM docs WHERE path = 'manuals/ai/retries.md' AND heading = 'Backoff'`).get() as any).ref;
  const e: any = b.context.expand(ref, { surrounding: 1 });
  assert.equal(e.chunks.length, 3);
  assert.match(e.content, /Three attempts[\s\S]*Exponential[\s\S]*Count retries/);
  const n: any = b.context.expand(ids.loop.id);
  assert.ok(n.relationships.some((r: any) => r.rel === 'depends_on'));
  assert.throws(() => b.context.expand(ids.secret.id), /sensitive/);
});
