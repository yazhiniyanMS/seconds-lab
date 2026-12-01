/**
 * Retrieval evaluation. Usage: node bench/retrieval-eval.ts [--json] [--floor X] [--weights '{"semantic":0.35}']
 * Builds a vault from bench/retrieval-dataset.ts, then measures keyword-only vs hybrid (real local models via Ollama).
 * Writes bench/results-retrieval.json. Numbers are whatever the run produces; nothing is hand-edited.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const TMP = mkdtempSync(join(tmpdir(), 'brainos-eval-'));
process.env.BRAINOS_HOME = join(TMP, 'home');
const { Vault } = await import('../src/vault/vault.ts');
const { Brain } = await import('../src/brain.ts');
const { Search } = await import('../src/search/search.ts');
const { EmbeddingIndex, makeProvider, discoverModels } = await import('../src/search/embeddings.ts');
const { ContextEngine } = await import('../src/context/context.ts');
const { MEMORIES, DOCS, QUERIES, PROJECTS, distractors } = await import('./retrieval-dataset.ts');

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const weightOverride = arg('--weights') ? JSON.parse(arg('--weights')!) : {};

Vault.create(join(TMP, 'v'), 'Eval');
const b = Brain.open(join(TMP, 'v'));
for (const p of PROJECTS) b.projects.create(p);
const keyToRef = new Map<string, string>();
const all = [...MEMORIES, ...distractors()];
for (const m of all) {
  const n = b.neurons.create({ type: m.type, title: m.title, content: m.content, project: m.project, aliases: m.aliases, tags: m.tags, importance: m.importance, people: m.people,
    status: (m.status as any) ?? 'active' }, { by: 'user' });
  keyToRef.set(m.key, n.id);
}
for (const m of all) for (const [rel, to] of m.links ?? []) b.neurons.link(keyToRef.get(m.key)!, rel, keyToRef.get(to)!, { by: 'user' });
for (const d of DOCS) { b.vault.write(d.path, d.text); keyToRef.set(d.key, `doc:${d.path}`); }
b.indexer.scan();
const refToKey = (ref: string) => { const base = ref.startsWith('doc:') ? `doc:${ref.slice(4).split('#')[0]}` : ref; for (const [k, v] of keyToRef) if (v === base) return k; return null; };

const weights = { ...b.vault.settings().ranking, ...weightOverride };
const runtime = await discoverModels();
type Cfg = { name: string; mode: 'hybrid' | 'keyword' | 'semantic'; model?: string };
const cfgs: Cfg[] = [{ name: 'keyword (FTS + entity + graph)', mode: 'keyword' }];
for (const model of ['nomic-embed-text', 'all-minilm']) if (runtime.models.some((m) => m.name === model)) {
  cfgs.push({ name: `hybrid + ${model}`, mode: 'hybrid', model }, { name: `semantic only (${model})`, mode: 'semantic', model });
}

const results: any[] = [];
for (const cfg of cfgs) {
  let idx = null, embedMs = 0;
  if (cfg.model) {
    const prov = makeProvider({ provider: 'ollama', model: cfg.model })!;
    if (arg('--floor')) prov.calibration.floor = Number(arg('--floor'));
    idx = new EmbeddingIndex(b.db, prov);
    const t = performance.now(); await idx.sync(); embedMs = Math.round(performance.now() - t);
  }
  const s = new Search(b.db, b.graph, weights, idx);
  const ctx = new ContextEngine(b.db, s, b.vault.settings());
  const per: any[] = [];
  for (const q of QUERIES) {
    const t = performance.now();
    const r = await s.search(q.q, { mode: cfg.mode, limit: 10, includeSuperseded: q.category === 'history' });
    const ms = performance.now() - t;
    const keys = r.hits.map((h) => refToKey(h.ref));
    const top5 = keys.slice(0, 5);
    const found5 = q.expect.filter((e) => top5.includes(e)).length;
    const firstRank = keys.findIndex((k) => k && q.expect.includes(k));
    let ctxFound: number | null = null;
    if (q.expect.length) {
      const p = await ctx.build({ task: q.q, project: q.project, preset: 'balanced', mode: cfg.mode, includeSuperseded: q.category === 'history' });
      const ck = new Set(p.items.map((i) => refToKey(i.ref.startsWith('doc:') ? `doc:${i.path}` : i.ref)));
      ctxFound = q.expect.filter((e) => ck.has(e)).length / q.expect.length;
    }
    per.push({ q: q.q, category: q.category, expect: q.expect, got: keys.slice(0, 5), returned: r.hits.length, recall5: q.expect.length ? found5 / q.expect.length : null,
      precision5: q.expect.length && top5.length ? found5 / Math.min(5, top5.length) : null, rr: q.expect.length ? (firstRank >= 0 ? 1 / (firstRank + 1) : 0) : null, hit1: q.expect.length ? (q.expect.includes(keys[0] ?? '') ? 1 : 0) : null,
      unrelatedHits: q.expect.length ? null : r.hits.length, ctx: ctxFound, ms });
  }
  const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length ? Math.round((v.reduce((a, c) => a + c, 0) / v.length) * 1000) / 1000 : null; };
  const lat = per.map((p) => p.ms).sort((a, c) => a - c);
  const cats = [...new Set(QUERIES.map((q) => q.category))];
  results.push({ config: cfg.name, embed_ms: embedMs, recall_at_5: avg(per.map((p) => p.recall5)), hit_at_1: avg(per.map((p) => p.hit1)), mrr: avg(per.map((p) => p.rr)),
    precision_at_5: avg(per.map((p) => p.precision5)), context_recall: avg(per.map((p) => p.ctx)),
    unrelated_queries_with_results: per.filter((p) => p.unrelatedHits !== null && p.unrelatedHits > 0).length + '/' + per.filter((p) => p.unrelatedHits !== null).length,
    p50_ms: Math.round(lat[Math.floor(lat.length / 2)] * 10) / 10, p95_ms: Math.round(lat[Math.floor(lat.length * 0.95)] * 10) / 10,
    by_category: Object.fromEntries(cats.map((c) => [c, avg(per.filter((p) => p.category === c).map((p) => p.category === 'unrelated' ? (p.unrelatedHits === 0 ? 1 : 0) : p.recall5))])), per });
}
const summary = results.map(({ per, by_category, ...r }) => r);
console.table(summary);
console.table(Object.fromEntries(results.map((r) => [r.config, r.by_category])));
if (process.argv.includes('--misses')) for (const r of results) { console.log(`\n== ${r.config}`); for (const p of r.per) if ((p.recall5 ?? 1) < 1 || (p.unrelatedHits ?? 0) > 0) console.log(`  ${p.category.padEnd(12)} ${p.q}\n     expect ${p.expect.join(',') || '(nothing)'} got ${p.got.join(',')}`); }
writeFileSync(fileURLToPath(new URL('./results-retrieval.json', import.meta.url)), JSON.stringify({ date: new Date().toISOString(), machine: `${process.platform} ${process.arch} node ${process.version}`,
  dataset: { memories: all.length, documents: DOCS.length, queries: QUERIES.length }, weights, results }, null, 1));
b.close();
rmSync(TMP, { recursive: true, force: true });
