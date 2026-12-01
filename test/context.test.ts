import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, seed, USER } from './helpers.ts';
import { estimateTokens } from '../src/core/text.ts';

const b = freshBrain();
const ids = seed(b);
// Bulk up the nexus project so budgets actually bind.
for (let i = 0; i < 60; i++) b.neurons.create({ type: 'technical', title: `Tool calling detail ${i}`, content: `Provider tool calling detail ${i}: ` + 'the adapter maps arguments and validates schemas. '.repeat(8), project: 'nexus' }, USER);
b.vault.write('manuals/ai/tool-calling.md', '# Tool calling manual\n\n## Overview\n' + 'Tool calling lets models invoke functions. '.repeat(40) + '\n\n## Retries\nRetry tool calls with backoff. '.repeat(3));
b.indexer.scan();

test('every preset respects its token budget', async () => {
  for (const preset of ['minimal', 'balanced', 'engineering', 'deep', 'historical']) {
    const p = await b.context.build({ task: 'debug provider tool calling retries in the agent loop', project: 'nexus', preset });
    assert.ok(p.used <= p.budget, `${preset}: ${p.used} > ${p.budget}`);
    assert.equal(p.used, estimateTokens(p.text));
    assert.ok(p.items.every((i) => i.tier <= p.maxTier));
  }
});

test('custom small budget is respected and overflow is reported as omitted, not dumped', async () => {
  const p = await b.context.build({ task: 'tool calling', project: 'nexus', budget: 400 });
  assert.ok(p.used <= 400, `${p.used}`);
  assert.ok(p.omitted.length > 0);
});

test('important project decisions are always included for project-scoped tasks', async () => {
  const p = await b.context.build({ task: 'what should I work on next', project: 'nexus', preset: 'minimal' });
  assert.ok(p.items.some((i) => i.ref === ids.loop.id), p.items.map((i) => i.ref).join(','));
});

test('tier 0 carries pinned preferences; project overview is tier 1', async () => {
  const p = await b.context.build({ task: 'tool calling', project: 'nexus' });
  assert.ok(p.items.some((i) => i.tier === 0 && i.ref === ids.pref.id));
  assert.ok(p.items.some((i) => i.tier === 1 && i.ref.startsWith('doc:projects/nexus/PROJECT.md')));
});

test('a project-scoped context contains no other project\'s memories', async () => {
  const p = await b.context.build({ task: 'sun compost gait tool calling', project: 'nexus', preset: 'deep' });
  for (const i of p.items) if (i.ref.startsWith('n_')) assert.ok(![ids.tomato.id, ids.compost.id, ids.gait.id].includes(i.ref), i.title);
});

test('near-duplicates are removed', async () => {
  const d1 = b.neurons.create({ type: 'fact', title: 'Zebra crossing rule A', content: 'Pedestrians at a zebra crossing have priority over vehicles in the United Kingdom.' }, USER);
  const d2 = b.neurons.create({ type: 'fact', title: 'Zebra crossing rule B', content: 'Pedestrians at a zebra crossing have priority over vehicles in the United Kingdom.' }, USER);
  const p = await b.context.build({ task: 'zebra crossing pedestrians priority' });
  const included = p.items.filter((i) => i.ref === d1.id || i.ref === d2.id).length;
  assert.equal(included, 1);
  assert.ok(p.omitted.some((o) => /near-duplicate/.test(o.reason)));
});

test('sensitive data stays out of context by default', async () => {
  const p = await b.context.build({ task: 'bank PIN notebook', preset: 'deep' });
  assert.ok(!p.items.some((i) => i.ref === ids.secret.id));
});

test('unknown preset and unknown project produce clear errors', async () => {
  await assert.rejects(b.context.build({ task: 'x', preset: 'nope' }), /Unknown preset/);
  await assert.rejects(b.context.build({ task: 'x', project: 'nope' }), /not indexed/);
});

test('retrieval transparency: every item says why it was included', async () => {
  const p = await b.context.build({ task: 'streaming parser', project: 'nexus' });
  assert.ok(p.items.length > 0 && p.items.every((i) => i.why.length > 0));
});
