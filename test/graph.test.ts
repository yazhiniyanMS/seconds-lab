import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, seed, USER } from './helpers.ts';
import { discover } from '../src/graph/discovery.ts';
import { timeline } from '../src/graph/timeline.ts';
import { loadGraphState, saveGraphState, resetGraphState } from '../src/graph/state.ts';
import { nodeDetail } from '../src/graph/detail.ts';
import { parseFilter } from '../src/graph/query.ts';

const b = freshBrain('graph');
const ids = seed(b);
const L = (x: any) => x.id;
// Relationships over real neurons: a chain and a cycle.
const add = (x: any) => b.neurons.create(x, USER);
const bob = add({ type: 'person', title: 'Bob Tanaka', aliases: ['BT'], content: 'Backend engineer on Nexus.' });
const cache = add({ type: 'technical', title: 'Response cache', project: 'nexus', tags: ['perf'], topics: ['caching'] });
const task = add({ type: 'task', title: 'Add cache metrics', project: 'nexus' });
b.neurons.link(ids.loop.id, 'depends_on', ids.provider.id, USER);
b.neurons.link(ids.provider.id, 'related_to', cache.id, USER);
b.neurons.link(cache.id, 'related_to', ids.loop.id, USER);           // cycle loop→provider→cache→loop
b.neurons.link(cache.id, 'created_by', bob.id, USER);
b.neurons.link(task.id, 'implemented_in', cache.id, USER);
b.neurons.link(ids.loop.id, 'supports', task.id, USER, 'proposed');
b.neurons.link(ids.gait.id, 'related_to', ids.alice.id, USER);

test('overview uses persisted neurons, respects limits, returns accurate edges', () => {
  const g = b.gq.overview({}, { nodes: 5 });
  assert.equal(g.nodes.length, 5);
  assert.ok(g.truncated);
  const set = new Set(g.nodes.map(L));
  for (const e of g.edges) assert.ok(set.has(e.src) && set.has(e.dst), 'edges only between returned nodes');
  const all = b.gq.overview({}, { nodes: 1000 });
  const dbEdges = (b.db.prepare(`SELECT COUNT(*) c FROM edges WHERE src IN (SELECT id FROM neurons WHERE status IN ('active','proposed')) AND dst_ref IN (SELECT id FROM neurons WHERE status IN ('active','proposed')) AND src != dst_ref`).get() as any).c;
  assert.equal(all.edges.filter((e) => !e.src.startsWith('doc:') && !e.dst.startsWith('doc:')).length, dbEdges);
  const e = all.edges.find((x) => x.src === ids.loop.id && x.rel === 'supports')!;
  assert.equal(e.status, 'proposed');
  assert.equal(e.editable, true);
  assert.ok(e.created);
});

test('neighbourhood: depth limits, hops, cycles terminate, node limit', () => {
  const d1 = b.gq.neighborhood(ids.loop.id, 1);
  assert.deepEqual(new Set(d1.nodes.filter((n) => n.hop === 1).map(L)), new Set([ids.provider.id, cache.id, task.id]));
  const d2 = b.gq.neighborhood(ids.loop.id, 2);
  assert.ok(d2.nodes.some((n) => n.id === bob.id && n.hop === 2 && n.via === cache.id));
  assert.equal(new Set(d2.nodes.map(L)).size, d2.nodes.length, 'no duplicates despite cycle');
  const d4 = b.gq.neighborhood(ids.loop.id, 99);   // clamped to max depth; must terminate
  assert.ok(d4.nodes.length >= d2.nodes.length);
  const capped = b.gq.neighborhood(ids.loop.id, 2, {}, { nodes: 2 });
  assert.equal(capped.nodes.length, 2);
  assert.ok(capped.truncated);
  assert.throws(() => b.gq.neighborhood('n_missing00000000000000'), /No graph node/);
});

test('relationship filter limits traversal and returned edges', () => {
  const g = b.gq.neighborhood(ids.loop.id, 2, { rels: ['depends_on'] });
  assert.deepEqual(g.nodes.map(L).sort(), [ids.loop.id, ids.provider.id].sort());
  assert.ok(g.edges.every((e) => e.rel === 'depends_on'));
});

test('combinable filters: type, project, tag, topic, importance, status, source, date', () => {
  const ty = b.gq.overview({ types: ['decision', 'technical'], projects: ['nexus'] }, { nodes: 100 });
  assert.ok(ty.nodes.length > 0 && ty.nodes.every((n) => ['decision', 'technical'].includes(n.type) && n.project === 'nexus'));
  assert.deepEqual(b.gq.overview({ tags: ['PERF'] }).nodes.map(L), [cache.id]);
  assert.deepEqual(b.gq.overview({ topics: ['caching'] }).nodes.map(L), [cache.id]);
  assert.ok(b.gq.overview({ minImportance: 5 }).nodes.every((n) => n.importance >= 5));
  assert.equal(b.gq.overview({ sources: ['agent'] }).nodes.length, 0);
  assert.equal(b.gq.overview({ since: '2999-01-01' }).nodes.length, 0, 'empty state, not an error');
  const people = b.gq.overview({ people: ['Bob Tanaka'] }).nodes.map(L);
  assert.ok(people.includes(cache.id), 'linked to the person');
  // Filtering is a view: the data is untouched.
  assert.equal(b.gq.overview({}, { nodes: 1000 }).nodes.filter((n) => n.kind === 'neuron').length, b.neurons.list({ limit: 500 }).filter((n) => ['active', 'proposed'].includes(n.status)).length);
});

test('archived/superseded visibility is controlled by status filter', () => {
  const old = add({ type: 'fact', title: 'Old cache TTL is 5 minutes', project: 'nexus' });
  const nu = add({ type: 'fact', title: 'Cache TTL is 10 minutes', project: 'nexus' });
  b.neurons.supersede(old.id, nu.id, USER);
  assert.ok(!b.gq.overview({}, { nodes: 1000 }).nodes.some((n) => n.id === old.id));
  const withHist = b.gq.overview({ statuses: ['active', 'superseded'] }, { nodes: 1000 });
  assert.equal(withHist.nodes.find((n) => n.id === old.id)?.status, 'superseded');
  assert.ok(withHist.edges.some((e) => e.rel === 'supersedes' && e.src === nu.id && e.dst === old.id));
});

test('project / person / topic brains are scoped views of the same graph', () => {
  const p = b.gq.scoped('project', 'nexus');
  assert.equal(p.center, 'doc:projects/nexus/PROJECT.md');
  assert.ok(p.nodes.some((n) => n.id === 'doc:projects/nexus/PROJECT.md'));
  assert.ok(p.nodes.some((n) => n.id === bob.id), 'out-of-project person linked one hop away');
  assert.ok(!p.nodes.some((n) => n.id === ids.tomato.id));
  const pe = b.gq.scoped('person', 'Alice Moreno');
  assert.ok(pe.nodes.some((n) => n.id === ids.gait.id));
  const t = b.gq.scoped('topic', 'caching');
  assert.ok(t.nodes.some((n) => n.id === cache.id));
  assert.throws(() => b.gq.scoped('project', 'nope'), /not found/);
});

test('suggestions match title prefixes and aliases', () => {
  assert.equal(b.gq.suggest('resp')[0]?.id, cache.id);
  assert.equal(b.gq.suggest('bt')[0]?.id, bob.id);
  assert.deepEqual(b.gq.suggest(''), []);
});

test('alias appears in search entity detection', async () => {
  const r = await b.search.search('what did BT build');
  assert.ok(r.hits.some((h) => h.ref === bob.id && h.why.some((w) => /named entity/.test(w))));
});

test('node detail loads content only on demand and lists relationships both ways', () => {
  const d: any = nodeDetail(b, cache.id);
  assert.equal(d.neuron.title, 'Response cache');
  const dirs = d.relationships.map((r: any) => `${r.direction}:${r.rel}`).sort();
  assert.deepEqual(dirs, ['in:implemented_in', 'in:related_to', 'out:created_by', 'out:related_to'].sort());
  assert.ok(d.relationships.find((r: any) => r.direction === 'out' && r.rel === 'created_by').editable);
  assert.ok(!d.relationships.find((r: any) => r.direction === 'in').editable, 'edges are edited on their source neuron');
  assert.equal(d.project.slug, 'nexus');
  const doc: any = nodeDetail(b, 'doc:projects/nexus/PROJECT.md');
  assert.equal(doc.kind, 'doc');
  // Graph nodes never carry content.
  assert.ok(!('content' in b.gq.overview().nodes[0]));
});

test('relationship edits persist to files; restore after archive', () => {
  b.neurons.link(task.id, 'blocks', ids.bug.id, USER);
  assert.ok(b.vault.read(b.neurons.pathOf(task.id)).includes('rel: blocks'));
  b.neurons.unlink(task.id, 'blocks', ids.bug.id, USER);
  assert.ok(!b.gq.neighborhood(task.id, 1).edges.some((e) => e.rel === 'blocks'));
  const tmp = add({ type: 'idea', title: 'Restore me later' });
  b.neurons.archive(tmp.id);
  const arch = b.neurons.listArchived().find((a) => a.id === tmp.id)!;
  assert.ok(arch);
  b.neurons.restore(arch.path);
  assert.equal(b.neurons.get(tmp.id).title, 'Restore me later');
  assert.throws(() => b.neurons.restore('../../etc/passwd'), /not an archived/);
});

test('discovery is evidence-based', () => {
  const r = discover(b.db, b.gq);
  const sec = (k: string) => r.sections.find((s) => s.key === k)!;
  assert.equal(sec('hubs').items[0].ref, cache.id);
  assert.ok(sec('orphans').items.every((i) => i.evidence === '0 relationships'));
  assert.ok(sec('decision-tasks').items.length === 0 || sec('decision-tasks').items.every((i) => i.refs?.length === 2));
  assert.equal(sec('missing-links').kind, 'suggestion');
  const m = add({ type: 'observation', title: 'Pairing note', content: 'Paired with Alice Moreno on gait tuning.' });
  const r2 = discover(b.db, b.gq);
  assert.ok(r2.sections.find((s) => s.key === 'missing-links')!.items.some((i) => i.ref === m.id && /Alice Moreno/.test(i.evidence)));
  assert.ok(sec('clusters').explanation.includes('connected group'));
});

test('timeline: events by kind, date range and project; history not materialised as nodes', () => {
  const t = timeline(b.db, {});
  const kinds = new Set(t.events.map((e) => e.kind));
  for (const k of ['created', 'decision', 'link', 'superseded']) assert.ok(kinds.has(k as any), k);
  assert.ok(t.buckets.length >= 1);
  assert.equal(timeline(b.db, { since: '2999-01-01' }).events.length, 0);
  assert.ok(timeline(b.db, { project: 'garden' }).events.every((e) => e.project === 'garden'));
});

test('graph state persists per device and can be reset', () => {
  const vid = b.vault.meta.vault_id;
  assert.deepEqual(loadGraphState(vid), { version: 1 });
  saveGraphState(vid, { version: 1, layout: 'radial', depth: 2, presets: { nexusOnly: { filters: { projects: ['nexus'] } } }, pinned: { [cache.id]: [10, 20] } });
  assert.equal(loadGraphState(vid).layout, 'radial');
  assert.throws(() => saveGraphState(vid, { layout: 'spiral' }), /unknown layout/);
  assert.throws(() => saveGraphState(vid, { pinned: { x: ['a', 1] } }), /pinned/);
  assert.throws(() => saveGraphState(vid, { filters: { junk: 'x'.repeat(300_000) } }), /too large/);
  const r = resetGraphState(vid, true);
  assert.deepEqual(Object.keys(r.presets!), ['nexusOnly']);
  assert.equal(r.layout, undefined);
  assert.ok(!b.vault.listFiles('', { includeSystem: true }).some((f) => /graph-state/.test(f.path)), 'not stored in the vault');
});

test('filter parsing drops unknown keys and rejects bad shapes', () => {
  assert.deepEqual(parseFilter('{"types":["a",1],"evil":"x","minImportance":3}'), { types: ['a'], projects: undefined, people: undefined, topics: undefined, tags: undefined, rels: undefined, statuses: undefined, sources: undefined, minImportance: 3, minConfidence: undefined, since: undefined, until: undefined, includeDocs: undefined });
  assert.throws(() => parseFilter('[1]'), /object/);
});
