/**
 * Graph benchmark. Usage: node bench/graph-bench.ts [sizes...]   (default 1000 5000 10000 25000)
 * Measures real index + query paths on generated vaults; prints a table and writes bench/results-graph.json.
 */
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const TMP = mkdtempSync(join(tmpdir(), 'brainos-bench-'));
process.env.BRAINOS_HOME = join(TMP, 'home');
const { Brain } = await import('../src/brain.ts');
const { generateVault } = await import('./generate.ts');
const { discover } = await import('../src/graph/discovery.ts');
const { timeline } = await import('../src/graph/timeline.ts');

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
const SIZES = sizes.length ? sizes : [1000, 5000, 10000, 25000];

function time<T>(fn: () => T, reps = 5): { ms: number; r: T } {
  let r!: T; const ts: number[] = [];
  for (let i = 0; i < reps; i++) { const t = performance.now(); r = fn(); ts.push(performance.now() - t); }
  ts.sort((a, b) => a - b);
  return { ms: Math.round(ts[Math.floor(ts.length / 2)] * 10) / 10, r }; // median
}
async function timeA<T>(fn: () => Promise<T>, reps = 5) {
  const ts: number[] = []; let r!: T;
  for (let i = 0; i < reps; i++) { const t = performance.now(); r = await fn(); ts.push(performance.now() - t); }
  ts.sort((a, b) => a - b); return { ms: Math.round(ts[Math.floor(ts.length / 2)] * 10) / 10, r };
}
const mb = () => Math.round(process.memoryUsage().heapUsed / 1048576);

const rows: any[] = [];
for (const n of SIZES) {
  const dir = join(TMP, `v${n}`);
  let t = performance.now();
  const { ids } = generateVault(dir, n);
  const genMs = Math.round(performance.now() - t);
  global.gc?.();
  const heap0 = mb();
  t = performance.now();
  const b = Brain.open(dir, { scan: false });
  const scan = b.indexer.scan();
  const indexMs = Math.round(performance.now() - t);
  const edges = (b.db.prepare('SELECT COUNT(*) c FROM edges').get() as any).c;
  const reopen = time(() => b.indexer.scan(), 3).ms; // incremental no-op scan
  const ov300 = time(() => b.gq.overview({}, { nodes: 300 }));
  const ov2500 = time(() => b.gq.overview({}, { nodes: 2500, edges: 20000 }));
  const hub = ids[0], leaf = ids[n - 1];
  const nb1 = time(() => b.gq.neighborhood(hub, 1, {}, { nodes: 300 }));
  const nb2 = time(() => b.gq.neighborhood(leaf, 2, {}, { nodes: 300 }));
  const nb3 = time(() => b.gq.neighborhood(leaf, 3, {}, { nodes: 1000 }));
  const proj = time(() => b.gq.scoped('project', 'proj-0', {}, { nodes: 300 }));
  const filt = time(() => b.gq.overview({ types: ['decision', 'technical'], minImportance: 3, tags: ['cache'] }, { nodes: 300 }));
  const sugg = time(() => b.gq.suggest('cache'));
  const search = await timeA(() => b.search.search('cache provider retry'));
  const facets = time(() => b.gq.facets(), 3);
  const disc = time(() => discover(b.db, b.gq), 1);
  const tl = time(() => timeline(b.db, { since: '2024-06-01', until: '2024-12-31' }), 3);
  // Incremental update of one file in a large vault (was O(all edges) before Milestone 3).
  const upd = time(() => b.neurons.update(ids[Math.floor(n / 2)], { importance: 4 }, { by: 'user' }), 3);
  const heap1 = mb();
  rows.push({ neurons: n, edges, gen_ms: genMs, index_ms: indexMs, index_errors: scan.errors.length, noop_scan_ms: reopen, overview300_ms: ov300.ms, overview300_edges: ov300.r.edges.length,
    overview2500_ms: ov2500.ms, nbhd_d1_hub_ms: nb1.ms, nbhd_d1_hub_nodes: nb1.r.nodes.length, nbhd_d2_ms: nb2.ms, nbhd_d2_nodes: nb2.r.nodes.length, nbhd_d3_ms: nb3.ms, nbhd_d3_nodes: nb3.r.nodes.length,
    project_ms: proj.ms, filtered_ms: filt.ms, suggest_ms: sugg.ms, search_ms: search.ms, facets_ms: facets.ms, discovery_ms: disc.ms, timeline_ms: tl.ms, update_one_ms: upd.ms,
    heap_mb: heap1, heap_delta_mb: heap1 - heap0 });
  console.error(`done ${n}`);
  b.close();
  rmSync(dir, { recursive: true, force: true });
}
console.table(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.endsWith('_nodes') && !k.endsWith('_edges') && k !== 'index_errors'))));
const out = { machine: `${process.platform} ${process.arch}, node ${process.version}`, date: new Date().toISOString(), note: 'median of 5 runs (3 for slower ops, 1 for discovery); times in ms', rows };
writeFileSync(fileURLToPath(new URL('./results-graph.json', import.meta.url)), JSON.stringify(out, null, 1));
rmSync(TMP, { recursive: true, force: true });
