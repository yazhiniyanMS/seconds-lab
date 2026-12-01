import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import type { EmbeddingConfig } from '../vault/home.ts';

/** Optional semantic layer. Disabled by default; never calls non-loopback endpoints. */
export interface EmbeddingProvider { model: string; embed(texts: string[]): Promise<Float32Array[]> }

export function makeProvider(cfg: EmbeddingConfig | undefined): EmbeddingProvider | null {
  if (!cfg || cfg.provider === 'none') return null;
  if (cfg.provider === 'ollama') {
    const endpoint = cfg.endpoint ?? 'http://127.0.0.1:11434';
    const host = new URL(endpoint).hostname;
    if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) throw err('NON_LOCAL_ENDPOINT', `Embedding endpoint must be local, got ${host}`);
    const model = cfg.model ?? 'nomic-embed-text';
    return {
      model: `ollama:${model}`,
      async embed(texts) {
        const res = await fetch(`${endpoint}/api/embed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, input: texts }) });
        if (!res.ok) throw err('EMBEDDING_FAILED', `Ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const j = (await res.json()) as { embeddings: number[][] };
        return j.embeddings.map((v) => normalize(Float32Array.from(v)));
      },
    };
  }
  throw err('UNKNOWN_PROVIDER', `Unknown embedding provider ${(cfg as any).provider}`);
}

export function normalize(v: Float32Array): Float32Array {
  let s = 0; for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

export const cosine = (a: Float32Array, b: Float32Array) => { let s = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };

const toBlob = (v: Float32Array) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const fromBlob = (b: Uint8Array) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

/** Embedding cache keyed by (ref, model). Switching models just embeds again; the vault is untouched. */
export class EmbeddingIndex {
  db: DatabaseSync;
  provider: EmbeddingProvider;
  constructor(db: DatabaseSync, provider: EmbeddingProvider) { this.db = db; this.provider = provider; }

  /** Embed every indexed item whose content changed since its last embedding. */
  async sync(batch = 32): Promise<{ embedded: number; total: number }> {
    const rows = this.db.prepare(`SELECT ref, title || char(10) || body AS text FROM fts`).all() as { ref: string; text: string }[];
    const have = new Map<string, string>();
    for (const r of this.db.prepare('SELECT ref, hash FROM embeddings WHERE model = ?').all(this.provider.model) as any[]) have.set(r.ref, r.hash);
    const todo = rows.filter((r) => have.get(r.ref) !== sha256(r.text));
    const ins = this.db.prepare('INSERT OR REPLACE INTO embeddings(ref, model, hash, dim, vec) VALUES (?,?,?,?,?)');
    for (let i = 0; i < todo.length; i += batch) {
      const chunk = todo.slice(i, i + batch);
      const vecs = await this.provider.embed(chunk.map((c) => c.text.slice(0, 8000)));
      chunk.forEach((c, j) => ins.run(c.ref, this.provider.model, sha256(c.text), vecs[j].length, toBlob(vecs[j])));
    }
    this.db.prepare(`DELETE FROM embeddings WHERE model = ? AND ref NOT IN (SELECT ref FROM fts)`).run(this.provider.model);
    return { embedded: todo.length, total: rows.length };
  }

  coverage(): { embedded: number; total: number } {
    const total = (this.db.prepare('SELECT COUNT(*) c FROM fts').get() as any).c;
    const embedded = (this.db.prepare('SELECT COUNT(*) c FROM embeddings WHERE model = ?').get(this.provider.model) as any).c;
    return { embedded, total };
  }

  /** Brute-force cosine over cached vectors. Adequate to ~100k items on a laptop; ANN index is a documented future step. */
  async query(text: string, k = 50): Promise<Map<string, number>> {
    const [q] = await this.provider.embed([text]);
    const out: { ref: string; s: number }[] = [];
    for (const r of this.db.prepare('SELECT ref, vec FROM embeddings WHERE model = ?').iterate(this.provider.model) as any) {
      out.push({ ref: r.ref, s: cosine(q, fromBlob(r.vec)) });
    }
    out.sort((a, b) => b.s - a.s);
    return new Map(out.slice(0, k).map((o) => [o.ref, o.s]));
  }
}
