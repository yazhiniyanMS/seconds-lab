import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

/** Loads the browser's graph-core.js exactly as shipped (no DOM needed). */
const ctx: any = {};
runInNewContext(readFileSync(fileURLToPath(new URL('../src/ui/graph-core.js', import.meta.url)), 'utf8'), ctx);
const G = ctx.GraphCore;
/** Values created inside the VM have foreign prototypes; normalise before deep comparisons. */
const P = (x: any) => JSON.parse(JSON.stringify(x));

const node = (id: string, extra: any = {}) => ({ id, label: id, kind: 'neuron', type: 'fact', project: null, importance: 3, confidence: 0.9, status: 'active', updated: null, degree: 1, ...extra });
const edge = (src: string, dst: string, rel = 'related_to') => ({ id: `${src}|${rel}|${dst}`, src, dst, rel, status: 'confirmed', origin: 'frontmatter', editable: true });
let seed = 1; const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('merge keeps positions of existing nodes (stable layout) and places new nodes near their anchor', () => {
  const m = new G.GraphModel();
  m.merge({ nodes: [node('a'), node('b')], edges: [edge('a', 'b')] }, undefined, rng);
  const a = m.nodes.get('a'); a.x = 1000; a.y = 1000;
  m.merge({ nodes: [node('a', { label: 'A2' }), node('c', { via: 'a' })], edges: [edge('a', 'c')] }, 'a', rng);
  assert.equal(m.nodes.get('a').x, 1000, 'existing position preserved');
  assert.equal(m.nodes.get('a').label, 'A2', 'metadata refreshed');
  const c = m.nodes.get('c');
  assert.ok(Math.hypot(c.x - 1000, c.y - 1000) < 120, 'new node placed near anchor');
  assert.equal(c.origin, 'a');
  assert.deepEqual(P(m.neighbors('a').sort()), ['b', 'c']);
});

test('collapse removes nodes expanded from a node, recursively, but keeps pinned/protected ones', () => {
  const m = new G.GraphModel();
  m.merge({ nodes: [node('r')], edges: [] }, undefined, rng);
  m.merge({ nodes: [node('x'), node('y')], edges: [edge('r', 'x'), edge('r', 'y')] }, 'r', rng);
  m.merge({ nodes: [node('x1'), node('x2')], edges: [edge('x', 'x1'), edge('x', 'x2')] }, 'x', rng);
  m.nodes.get('y').pinned = true;
  const removed = P(m.collapse('r', ['x2']).sort());
  assert.deepEqual(removed, ['x', 'x1']);
  assert.ok(m.nodes.has('y') && m.nodes.has('x2') && m.nodes.has('r'));
  assert.ok([...m.edges.values()].every((e: any) => m.nodes.has(e.src) && m.nodes.has(e.dst)), 'no dangling edges');
});

test('focus visibility uses BFS depth and is cycle-safe; filtering hides without deleting', () => {
  const m = new G.GraphModel();
  m.merge({ nodes: ['a', 'b', 'c', 'd'].map((x) => node(x, { type: x === 'd' ? 'person' : 'fact' })), edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a'), edge('c', 'd')] }, undefined, rng);
  assert.deepEqual([...m.visible({ focus: 'a', focusDepth: 1 })].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...m.visible({ focus: 'a', focusDepth: 2 })].sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual([...m.visible({ hiddenTypes: new Set(['person']) })].sort(), ['a', 'b', 'c']);
  assert.equal(m.nodes.size, 4);
  assert.deepEqual([...m.visible({ focus: 'a', focusDepth: 2, edgeOk: (e: any) => e.src !== 'c' })].sort(), ['a', 'b', 'c']);
});

test('arrow navigation picks the neighbour in the requested direction', () => {
  const m = new G.GraphModel();
  m.merge({ nodes: [node('o'), node('r'), node('u')], edges: [edge('o', 'r'), edge('o', 'u')] }, undefined, rng);
  Object.assign(m.nodes.get('o'), { x: 0, y: 0 }); Object.assign(m.nodes.get('r'), { x: 100, y: 5 }); Object.assign(m.nodes.get('u'), { x: 0, y: -100 });
  assert.equal(m.neighborInDirection('o', 1, 0), 'r');
  assert.equal(m.neighborInDirection('o', 0, -1), 'u');
  assert.equal(m.neighborInDirection('o', -1, 0), null);
});

test('layouts place every visible node; radial rings follow hop distance; hierarchical layers follow depth', () => {
  const m = new G.GraphModel();
  const ns = Array.from({ length: 30 }, (_, i) => node(`n${i}`, { project: i % 3 ? 'p1' : 'p2' }));
  const es = ns.slice(1).map((n, i) => edge(`n${Math.floor(i / 3)}`, n.id));
  m.merge({ nodes: ns, edges: es }, undefined, rng);
  const vis = new Set(ns.map((n) => n.id));
  const rad = G.radialLayout(m, vis, 'n0');
  assert.equal(rad.size, 30);
  const dist = m.bfs('n0', 99);
  for (const [id, [x, y]] of rad) assert.ok(Math.abs(Math.hypot(x, y) - dist.get(id) * 150) < 1e-6, id);
  const hier = G.hierarchicalLayout(m, vis, 'n0');
  for (const [id, [, y]] of hier) assert.equal(y, dist.get(id) * 130);
  const cl = G.clusteredLayout(m, vis, (n: any) => n.project);
  assert.equal(cl.pos.size, 30);
  assert.equal(cl.centers.size, 2);
});

test('force layout converges and separates overlapping nodes (grid repulsion)', () => {
  const m = new G.GraphModel();
  const ns = Array.from({ length: 200 }, (_, i) => node(`n${i}`));
  m.merge({ nodes: ns, edges: ns.slice(1).map((n, i) => edge(`n${i}`, n.id)) }, undefined, rng);
  for (const n of m.nodes.values()) { n.x = rng() * 10; n.y = rng() * 10; }
  const vis = new Set(ns.map((n) => n.id));
  let first = 0, last = 0;
  for (let i = 0; i < 300; i++) { const mv = G.forceTick(m, vis, 1); if (i === 0) first = mv; last = mv; }
  assert.ok(last < first, `movement decreases (${first.toFixed(0)} → ${last.toFixed(0)})`);
  let minD = Infinity; const arr = [...m.nodes.values()];
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) minD = Math.min(minD, Math.hypot(arr[i].x - arr[j].x, arr[i].y - arr[j].y));
  assert.ok(minD > 3, `nodes no longer overlap (min distance ${minD.toFixed(1)})`);
  const pinned = arr[5]; pinned.pinned = true; const px = pinned.x;
  G.forceTick(m, vis, 1);
  assert.equal(pinned.x, px, 'pinned nodes do not move');
});

test('force tick scales roughly linearly (5k vs 1k nodes), independent of machine speed', () => {
  const time = (n: number) => {
    const m = new G.GraphModel();
    const ns = Array.from({ length: n }, (_, i) => node(`n${i}`));
    m.merge({ nodes: ns, edges: ns.slice(1).map((x, i) => edge(`n${Math.floor(i / 4)}`, x.id)) }, undefined, rng);
    const vis = new Set(ns.map((x) => x.id));
    G.forceTick(m, vis, 1); // warm up
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) G.forceTick(m, vis, 1);
    return performance.now() - t0;
  };
  const small = Math.max(time(1000), 5), big = time(5000);
  // Linear growth gives ≈ 5×, a quadratic algorithm ≈ 25×. Allow generous noise on shared CI runners.
  assert.ok(big / small < 14, `5k took ${big.toFixed(0)} ms vs ${small.toFixed(0)} ms for 1k (${(big / small).toFixed(1)}×)`);
  assert.ok(big < 8000, `${big.toFixed(0)} ms for 10 ticks at 5k nodes`);
});

test('labels never overlap unless forced; hit-testing finds the nearest node', () => {
  const cands = [{ x: 0, y: 12, w: 100, h: 12, pri: 3 }, { x: 10, y: 12, w: 100, h: 12, pri: 2 }, { x: 0, y: 60, w: 50, h: 12, pri: 1 }, { x: 5, y: 12, w: 10, h: 12, pri: 0, force: true }];
  const placed = G.placeLabels(cands, 10);
  assert.deepEqual(P(placed.map((c: any) => c.pri)), [3, 1, 0]);
  const idx = G.buildIndex([{ id: 'a', sx: 10, sy: 10, sr: 5 }, { id: 'b', sx: 200, sy: 200, sr: 5 }]);
  assert.equal(idx.hit(12, 11).id, 'a');
  assert.equal(idx.hit(100, 100), null);
  assert.ok(G.distToSegment(5, 5, 0, 0, 10, 0) === 5);
});

test('visual encoding: shapes encode type category so colour is not the only signal', () => {
  assert.equal(G.shapeFor('decision'), 'diamond');
  assert.equal(G.shapeFor('person'), 'circle');
  assert.equal(G.shapeFor('manual'), 'page');
  assert.equal(G.shapeFor('some-custom-type'), 'circle');
  assert.ok(G.nodeRadius({ importance: 5, degree: 100 }) > G.nodeRadius({ importance: 1, degree: 0 }));
  assert.deepEqual(P(G.edgeStyle('contradicts').dash), [6, 4]);
});
