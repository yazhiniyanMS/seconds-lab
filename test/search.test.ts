import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, seed, USER } from './helpers.ts';

const b = freshBrain();
const ids = seed(b);

test('searching a project topic retrieves that project\'s memories first', async () => {
  const r = await b.search.search('agent loop tool call retries');
  assert.equal(r.hits[0].ref, ids.loop.id);
  assert.ok(r.hits.slice(0, 3).every((h) => h.project === 'nexus' || h.kind !== 'neuron'));
});

test('an unrelated query returns nothing rather than padding with other context', async () => {
  for (const q of ['medieval french poetry', 'quarterly tax filing deadline', 'xylophone']) {
    const r = await b.search.search(q);
    assert.equal(r.hits.length, 0, `${q} → ${r.hits.map((h) => h.title).join(', ')}`);
  }
});

test('project scope keeps other projects out', async () => {
  const r = await b.search.search('sun compost gait tool calling', { project: 'garden' });
  assert.ok(r.hits.length > 0);
  assert.ok(r.hits.every((h) => !h.project || h.project === 'garden'), r.hits.map((h) => h.project).join(','));
});

test('sensitive memories are excluded unless explicitly requested', async () => {
  assert.equal((await b.search.search('bank PIN notebook')).hits.length, 0);
  const r = await b.search.search('bank PIN notebook', { privacy: ['public', 'normal', 'sensitive'] });
  assert.equal(r.hits[0]?.ref, ids.secret.id);
});

test('superseded memories are hidden by default and down-ranked when included', async () => {
  const nb = b.neurons.create({ type: 'decision', title: 'Agent loop retries tool calls five times', content: 'Retries raised to five with jitter.', project: 'nexus' }, USER);
  b.neurons.supersede(ids.loop.id, nb.id, USER);
  const r = await b.search.search('agent loop retries');
  assert.ok(!r.hits.some((h) => h.ref === ids.loop.id));
  const r2 = await b.search.search('agent loop retries', { includeSuperseded: true });
  const iOld = r2.hits.findIndex((h) => h.ref === ids.loop.id), iNew = r2.hits.findIndex((h) => h.ref === nb.id);
  assert.ok(iNew >= 0 && iOld > iNew);
});

test('entity mention boosts the person and explains why', async () => {
  const r = await b.search.search('what does Alice Moreno work on');
  assert.equal(r.hits[0].ref, ids.alice.id);
  assert.ok(r.hits[0].why.some((w) => /named entity/.test(w)));
});

test('results carry ranking signals and reasons; semantic reported honestly', async () => {
  const r = await b.search.search('streaming parser chunk');
  assert.equal(r.semantic, 'disabled');
  const top = r.hits[0];
  assert.equal(top.ref, ids.bug.id);
  assert.ok(top.signals.lexical > 0 && top.signals.semantic === 0);
  assert.ok(top.why.length > 0);
});

test('type and kind filters', async () => {
  const r = await b.search.search('tool calling', { types: ['technical'] });
  assert.deepEqual(r.hits.map((h) => h.ref), [ids.provider.id]);
  const docs = await b.search.search('orchestration runtime', { kinds: ['project'] });
  assert.ok(docs.hits.every((h) => h.kind === 'project') && docs.hits.length > 0);
});

test('stemming: plural/verb forms match', async () => {
  assert.equal((await b.search.search('tomato plant')).hits[0]?.ref, ids.tomato.id);
});
