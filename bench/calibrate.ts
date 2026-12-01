/** Measures cosine distributions per model: relevant (query, expected) pairs vs best match for unrelated queries. */
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const TMP = mkdtempSync(join(tmpdir(), 'brainos-cal-'));
process.env.BRAINOS_HOME = join(TMP, 'home');
const { Vault } = await import('../src/vault/vault.ts');
const { Brain } = await import('../src/brain.ts');
const { EmbeddingIndex, makeProvider } = await import('../src/search/embeddings.ts');
const { MEMORIES, DOCS, QUERIES, PROJECTS, distractors } = await import('./retrieval-dataset.ts');
Vault.create(join(TMP, 'v'), 'Cal');
const b = Brain.open(join(TMP, 'v'));
for (const p of PROJECTS) b.projects.create(p);
const k2r = new Map<string, string>();
for (const m of [...MEMORIES, ...distractors()]) k2r.set(m.key, b.neurons.create({ type: m.type, title: m.title, content: m.content, project: m.project, aliases: m.aliases }, { by: 'user' }).id);
for (const d of DOCS) { b.vault.write(d.path, d.text); k2r.set(d.key, `doc:${d.path}`); }
b.indexer.scan();
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, c) => a - c); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 1000) / 1000; };
for (const model of ['nomic-embed-text', 'all-minilm']) {
  const idx = new EmbeddingIndex(b.db, makeProvider({ provider: 'ollama', model })!);
  await idx.sync();
  const rel: number[] = [], unrel: number[] = [], top1: number[] = [], rank: number[] = [];
  for (const qq of QUERIES) {
    const text = qq.q.replace(/\b\w+:\S+/g, '').trim();
    const m = await idx.query(text, 400);
    const scores = [...m.entries()];
    if (!qq.expect.length) { unrel.push(scores[0][1]); continue; }
    top1.push(scores[0][1]);
    for (const e of qq.expect) {
      const base = k2r.get(e)!;
      const best = Math.max(...scores.filter(([r]) => r === base || r.startsWith(base + '#')).map(([, s]) => s));
      rel.push(best); rank.push(scores.findIndex(([r]) => r === base || r.startsWith(base + '#')));
    }
  }
  console.log(model, { relevant: { p10: q(rel, 0.1), p25: q(rel, 0.25), median: q(rel, 0.5) }, unrelated_best: { max: q(unrel, 0.99), median: q(unrel, 0.5) }, query_top1_median: q(top1, 0.5), relevant_rank_median: q(rank, 0.5) });
}
b.close(); rmSync(TMP, { recursive: true, force: true });
