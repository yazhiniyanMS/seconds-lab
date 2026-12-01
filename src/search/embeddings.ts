import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import type { EmbeddingConfig } from '../vault/home.ts';

/**
 * Optional semantic layer (docs/SEMANTIC_SEARCH.md). Runs only against a local runtime (Ollama on loopback).
 * Disabled unless configured; never downloads anything by itself.
 */
export interface EmbeddingProvider {
  /** Stable key stored with vectors, e.g. "ollama:nomic-embed-text". */
  model: string;
  /** Similarity calibration: cosine at/below `floor` ≈ unrelated, at/above `high` ≈ strongly related. */
  calibration: { floor: number; high: number };
  embed(texts: string[], kind: 'query' | 'document', signal?: AbortSignal): Promise<Float32Array[]>;
  /** Model content digest (changes when the model is replaced under the same name). */
  version?(): Promise<string | null>;
}

/**
 * Known models: task prefixes and similarity calibration. nomic-embed-text and all-minilm floors/highs were measured with
 * bench/calibrate.ts (floor ≈ max cosine of unrelated queries, high ≈ relevant-pair median); others are unmeasured defaults.
 */
export const MODEL_PROFILES: Record<string, { query?: string; document?: string; floor: number; high: number; dims: number; sizeMB: number; ctx: number; note: string }> = {
  'nomic-embed-text': { query: 'search_query: ', document: 'search_document: ', floor: 0.59, high: 0.76, dims: 768, sizeMB: 274, ctx: 8192, note: 'Default. Good quality, long context, Apache-2.0.' },
  'all-minilm': { floor: 0.4, high: 0.6, dims: 384, sizeMB: 46, ctx: 256, note: 'Smallest/fastest; short context (truncates long chunks).' },
  'mxbai-embed-large': { query: 'Represent this sentence for searching relevant passages: ', floor: 0.4, high: 0.75, dims: 1024, sizeMB: 670, ctx: 512, note: 'Higher quality, 2.5× larger.' },
  'bge-m3': { floor: 0.35, high: 0.7, dims: 1024, sizeMB: 1200, ctx: 8192, note: 'Multilingual, large.' },
};

const LOOPBACK = ['127.0.0.1', 'localhost', '::1', '[::1]'];

export function makeProvider(cfg: EmbeddingConfig | undefined): EmbeddingProvider | null {
  if (!cfg || cfg.provider === 'none') return null;
  if (cfg.provider === 'ollama') {
    const endpoint = cfg.endpoint ?? 'http://127.0.0.1:11434';
    const host = new URL(endpoint).hostname;
    if (!LOOPBACK.includes(host)) throw err('NON_LOCAL_ENDPOINT', `Embedding endpoint must be local, got ${host}`);
    const name = cfg.model ?? 'nomic-embed-text';
    const base = name.replace(/:latest$/, '');
    const prof = MODEL_PROFILES[base] ?? { floor: 0.3, high: 0.7 } as any;
    return {
      model: `ollama:${base}`,
      calibration: { floor: prof.floor, high: prof.high },
      async embed(texts, kind, signal) {
        const prefix = kind === 'query' ? prof.query ?? '' : prof.document ?? '';
        const res = await fetch(`${endpoint}/api/embed`, { method: 'POST', signal, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: name, input: texts.map((t) => prefix + t), truncate: true }) });
        if (!res.ok) throw err('EMBEDDING_FAILED', `Ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const j = (await res.json()) as { embeddings: number[][] };
        return j.embeddings.map((v) => normalize(Float32Array.from(v)));
      },
      async version() {
        const r = await fetch(`${endpoint}/api/tags`).catch(() => null);
        if (!r?.ok) return null;
        const j = (await r.json()) as { models: { name: string; digest: string }[] };
        const m = j.models.find((x) => x.name === name || x.name === `${name}:latest`);
        return m ? m.digest.slice(0, 12) : null;
      },
    };
  }
  throw err('UNKNOWN_PROVIDER', `Unknown embedding provider ${(cfg as any).provider}`);
}

/** Models installed in the local Ollama that can produce embeddings (model discovery). */
export async function discoverModels(endpoint = 'http://127.0.0.1:11434'): Promise<{ available: boolean; models: { name: string; sizeMB: number; digest: string; embedding: boolean; profile?: string }[]; error?: string }> {
  try {
    const r = await fetch(`${endpoint}/api/tags`, { signal: AbortSignal.timeout(2000) });
    const j = (await r.json()) as { models: { name: string; size: number; digest: string }[] };
    const out = [];
    for (const m of j.models) {
      const show = await fetch(`${endpoint}/api/show`, { method: 'POST', body: JSON.stringify({ model: m.name }) }).then((x) => x.json()).catch(() => ({})) as any;
      const embedding = Array.isArray(show.capabilities) ? show.capabilities.includes('embedding') : /embed|minilm|bge/.test(m.name);
      out.push({ name: m.name.replace(/:latest$/, ''), sizeMB: Math.round(m.size / 1048576), digest: m.digest.slice(0, 12), embedding, profile: MODEL_PROFILES[m.name.replace(/:latest$/, '')] ? 'known' : undefined });
    }
    return { available: true, models: out };
  } catch (e) { return { available: false, models: [], error: `Ollama not reachable at ${endpoint}: ${(e as Error).message}` }; }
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

export interface SyncProgress { done: number; total: number; embedded: number; failed: number; model: string; phase: 'scanning' | 'embedding' | 'done' | 'cancelled' | 'error'; error?: string; ms: number }

/** Text that represents an indexed item for embedding: title/heading path + body (bounded). */
function embedText(r: { title: string; body: string }) { return `${r.title}\n${r.body}`.slice(0, 6000); }

/**
 * Vector store keyed by (ref, model). Incremental: only items whose text hash changed are embedded.
 * Switching models stores vectors under the new key; old ones remain until pruned. Vectors are held in an
 * in-memory matrix (invalidated on change) because reading thousands of BLOBs per query is too slow.
 */
export class EmbeddingIndex {
  db: DatabaseSync;
  provider: EmbeddingProvider;
  private matrix: { gen: number; refs: string[]; dim: number; data: Float32Array } | null = null;
  private gen = 0;
  private qcache = new Map<string, Float32Array>();
  constructor(db: DatabaseSync, provider: EmbeddingProvider) { this.db = db; this.provider = provider; }

  /** Embed everything that changed. Resumable (hash-based), cancellable, reports progress, survives batch failures. */
  async sync(opts: { batch?: number; signal?: AbortSignal; onProgress?: (p: SyncProgress) => void; maxFailures?: number } = {}): Promise<SyncProgress> {
    const t0 = performance.now();
    const batch = opts.batch ?? 32;
    const p: SyncProgress = { done: 0, total: 0, embedded: 0, failed: 0, model: this.provider.model, phase: 'scanning', ms: 0 };
    const report = () => { p.ms = Math.round(performance.now() - t0); opts.onProgress?.({ ...p }); };
    // Model version change => existing vectors for this model are stale.
    const ver = await this.provider.version?.().catch(() => null);
    const metaKey = `embedding_version:${this.provider.model}`;
    const prev = (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(metaKey) as any)?.value;
    if (ver && prev && prev !== ver) this.db.prepare('DELETE FROM embeddings WHERE model = ?').run(this.provider.model);
    if (ver) this.db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(metaKey, ver);
    const rows = this.db.prepare(`SELECT ref, title, body FROM fts`).all() as { ref: string; title: string; body: string }[];
    const have = new Map<string, string>();
    for (const r of this.db.prepare('SELECT ref, hash FROM embeddings WHERE model = ?').all(this.provider.model) as any[]) have.set(r.ref, r.hash);
    const todo = rows.filter((r) => have.get(r.ref) !== sha256(embedText(r)));
    p.total = todo.length; p.phase = 'embedding'; report();
    const ins = this.db.prepare('INSERT OR REPLACE INTO embeddings(ref, model, hash, dim, vec) VALUES (?,?,?,?,?)');
    let consecutiveFailures = 0;
    for (let i = 0; i < todo.length; i += batch) {
      if (opts.signal?.aborted) { p.phase = 'cancelled'; report(); this.invalidate(); return p; }
      const chunk = todo.slice(i, i + batch);
      try {
        const vecs = await this.provider.embed(chunk.map(embedText), 'document', opts.signal);
        this.db.exec('BEGIN');
        chunk.forEach((c, j) => ins.run(c.ref, this.provider.model, sha256(embedText(c)), vecs[j].length, toBlob(vecs[j])));
        this.db.exec('COMMIT');
        p.embedded += chunk.length; consecutiveFailures = 0;
      } catch (e) {
        try { this.db.exec('ROLLBACK'); } catch { /* not in tx */ }
        if ((e as Error).name === 'AbortError') { p.phase = 'cancelled'; report(); this.invalidate(); return p; }
        p.failed += chunk.length; p.error = (e as Error).message;
        if (++consecutiveFailures >= (opts.maxFailures ?? 3)) { p.phase = 'error'; report(); this.invalidate(); return p; }
      }
      p.done = Math.min(todo.length, i + batch); report();
    }
    this.db.prepare(`DELETE FROM embeddings WHERE model = ? AND ref NOT IN (SELECT ref FROM fts)`).run(this.provider.model);
    p.phase = 'done'; this.invalidate(); report();
    return p;
  }

  invalidate() { this.gen++; this.matrix = null; }

  coverage(): { embedded: number; total: number; model: string; bytes: number } {
    const total = (this.db.prepare('SELECT COUNT(*) c FROM fts').get() as any).c;
    const r = this.db.prepare('SELECT COUNT(*) c, COALESCE(SUM(length(vec)), 0) b FROM embeddings WHERE model = ? AND ref IN (SELECT ref FROM fts)').get(this.provider.model) as any;
    return { embedded: r.c, total, model: this.provider.model, bytes: r.b };
  }

  /** Remove vectors of models other than the active one (after a model migration). */
  prune(): number {
    const r = this.db.prepare('DELETE FROM embeddings WHERE model != ?').run(this.provider.model);
    return Number(r.changes);
  }

  private load() {
    const count = (this.db.prepare('SELECT COUNT(*) c FROM embeddings WHERE model = ?').get(this.provider.model) as any).c as number;
    if (this.matrix && this.matrix.refs.length === count && this.matrix.gen === this.gen) return this.matrix;
    const refs: string[] = []; let dim = 0; let data = new Float32Array(0);
    let k = 0;
    for (const r of this.db.prepare('SELECT ref, dim, vec FROM embeddings WHERE model = ?').iterate(this.provider.model) as any) {
      if (!dim) { dim = r.dim; data = new Float32Array(count * dim); }
      if (r.dim !== dim) continue;
      data.set(fromBlob(r.vec), k * dim); refs.push(r.ref); k++;
    }
    this.matrix = { gen: this.gen, refs, dim, data: data.subarray(0, k * dim) };
    return this.matrix;
  }

  /** Unit vectors for the given refs that are embedded with the current model (for neuron-to-neuron similarity). */
  vectors(refs: Set<string>): Map<string, Float32Array> {
    const m = this.load(), out = new Map<string, Float32Array>();
    m.refs.forEach((r, i) => { if (refs.has(r)) out.set(r, normalize(m.data.slice(i * m.dim, (i + 1) * m.dim))); });
    return out;
  }

  /** Top-k cosine over the in-memory matrix (brute force; see PERFORMANCE.md for measured latency). */
  async query(text: string, k = 50): Promise<Map<string, number>> {
    let q = this.qcache.get(text);
    if (!q) {
      [q] = await this.provider.embed([text], 'query');
      if (this.qcache.size > 200) this.qcache.clear();
      this.qcache.set(text, q);
    }
    const m = this.load();
    if (!m.refs.length) return new Map();
    const scores = new Float32Array(m.refs.length);
    const d = m.dim;
    for (let i = 0; i < m.refs.length; i++) { let s = 0; const o = i * d; for (let j = 0; j < d; j++) s += q[j] * m.data[o + j]; scores[i] = s; }
    const idx = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a]).slice(0, k);
    return new Map(idx.map((i) => [m.refs[i], scores[i]]));
  }
}
