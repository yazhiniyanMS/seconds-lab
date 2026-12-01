/**
 * Semantic scan benchmark: brute-force cosine over the in-memory matrix at different vault sizes.
 * Vectors are random (latency does not depend on content); query embedding time is excluded and reported
 * separately from real runs (bench/results-retrieval.json embed_ms). Usage: node bench/semantic-bench.ts
 */
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const { migrate } = await import('../src/index/db.ts');
const { EmbeddingIndex, normalize } = await import('../src/search/embeddings.ts');
const rows: any[] = [];
for (const dim of [384, 768]) for (const n of [10000, 25000, 100000]) {
  const db = new DatabaseSync(':memory:'); migrate(db);
  const ins = db.prepare('INSERT INTO embeddings(ref, model, hash, dim, vec) VALUES (?,?,?,?,?)');
  db.exec('BEGIN');
  for (let i = 0; i < n; i++) { const v = normalize(Float32Array.from({ length: dim }, () => Math.random() - 0.5)); ins.run(`n_${i}`, 'bench', 'h', dim, new Uint8Array(v.buffer)); }
  db.exec('COMMIT');
  const q = normalize(Float32Array.from({ length: dim }, () => Math.random() - 0.5));
  const idx = new EmbeddingIndex(db, { model: 'bench', calibration: { floor: 0, high: 1 }, async embed() { return [q]; } });
  const h0 = process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
  let t = performance.now(); await idx.query('warm'); const loadMs = performance.now() - t;
  const h1 = process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
  const ts: number[] = [];
  for (let i = 0; i < 9; i++) { t = performance.now(); await idx.query(`q${i}`, 150); ts.push(performance.now() - t); }
  ts.sort((a, b) => a - b);
  rows.push({ dims: dim, vectors: n, first_query_incl_load_ms: Math.round(loadMs), query_median_ms: Math.round(ts[4] * 10) / 10, matrix_mb: Math.round((n * dim * 4) / 1048576), heap_delta_mb: Math.round((h1 - h0) / 1048576) });
  db.close();
}
console.table(rows);
writeFileSync(fileURLToPath(new URL('./results-semantic.json', import.meta.url)), JSON.stringify({ date: new Date().toISOString(), machine: `${process.platform} ${process.arch} node ${process.version}`, rows }, null, 1));
