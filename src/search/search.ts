import type { DatabaseSync } from 'node:sqlite';
import { terms } from '../core/text.ts';
import type { Graph } from '../neurons/graph.ts';
import type { EmbeddingIndex } from './embeddings.ts';
import type { Privacy } from '../security/permissions.ts';

export interface SearchOptions {
  limit?: number;
  kinds?: string[];            // neuron | manual | note | project | handoff
  types?: string[];            // neuron types
  project?: string;            // restrict to project (plus unscoped items that are graph-linked to it)
  strictProject?: boolean;     // only items inside the project
  person?: string;             // person name or id: boosts & filters by people/entity
  since?: string; until?: string;
  privacy?: Privacy[];
  includeProposed?: boolean;
  includeSuperseded?: boolean;
  exclude?: string[];          // refs to exclude
}

export interface Signals { lexical: number; semantic: number; entity: number; graph: number; importance: number; recency: number; confidence: number; source: number; priority: number; penalty: number }
export interface Hit {
  ref: string; kind: string; title: string; heading?: string; snippet: string; content: string; path: string;
  project?: string | null; type?: string; status?: string; updated?: string; score: number; signals: Signals; why: string[];
}

export interface SearchResult { query: string; hits: Hit[]; semantic: 'active' | 'disabled' | 'error'; semanticError?: string; candidates: number; ms: number }

const SOURCE_QUALITY: Record<string, number> = { user: 1, import: 0.8, agent: 0.6, rule: 0.5 };

/**
 * Hybrid retrieval. See docs/RANKING.md for the formula. Items with no lexical, semantic or entity relevance are
 * never returned, so unrelated queries return nothing instead of padding with popular items.
 */
export class Search {
  db: DatabaseSync;
  graph: Graph;
  weights: Record<string, number>;
  embeddings: EmbeddingIndex | null;
  constructor(db: DatabaseSync, graph: Graph, weights: Record<string, number>, embeddings: EmbeddingIndex | null = null) {
    this.db = db; this.graph = graph; this.weights = weights; this.embeddings = embeddings;
  }

  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const t0 = performance.now();
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 100);
    const qTerms = [...new Set(terms(query))].slice(0, 24);
    const privacy = new Set(opts.privacy ?? ['public', 'normal']);
    const cands = new Map<string, { bm?: number; sem?: number }>();

    // 1. Lexical (FTS5 BM25, porter stemming). Column weights: title 5, body 1, tags 2.
    if (qTerms.length) {
      const match = qTerms.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
      const rows = this.db.prepare(`SELECT ref, bm25(fts, 0, 0, 5.0, 1.0, 2.0) AS bm FROM fts WHERE fts MATCH ? ORDER BY bm LIMIT 300`).all(match) as { ref: string; bm: number }[];
      for (const r of rows) cands.set(r.ref, { bm: -r.bm });
    }
    // 2. Semantic (optional, local).
    let semantic: SearchResult['semantic'] = this.embeddings ? 'active' : 'disabled';
    let semanticError: string | undefined;
    if (this.embeddings && query.trim()) {
      try {
        for (const [ref, s] of await this.embeddings.query(query, 100)) cands.set(ref, { ...(cands.get(ref) ?? {}), sem: s });
      } catch (e) { semantic = 'error'; semanticError = (e as Error).message; }
    }
    // 3. Entity detection: does the query name a person/project/org/place?
    const ent = this.detectEntities(query, opts);
    for (const id of ent.neuronIds) if (!cands.has(id)) cands.set(id, {});
    const dist = ent.seeds.length ? this.graph.distances(ent.seeds, 2) : new Map<string, number>();

    const maxBm = Math.max(1e-9, ...[...cands.values()].map((c) => c.bm ?? 0));
    const now = Date.now();
    const w = this.weights;
    const hits: Hit[] = [];
    const exclude = new Set(opts.exclude ?? []);

    for (const [ref, c] of cands) {
      if (exclude.has(ref)) continue;
      const item = this.load(ref);
      if (!item) continue;
      if (!privacy.has((item.privacy ?? 'normal') as Privacy)) continue;
      if (opts.kinds && !opts.kinds.includes(item.kind)) continue;
      if (opts.types && (item.kind !== 'neuron' || !opts.types.includes(item.type ?? ''))) continue;
      if (item.status === 'archived') continue;
      if (item.status === 'proposed' && !opts.includeProposed) continue;
      if (item.status === 'superseded' && !opts.includeSuperseded) continue;
      if (opts.since && (item.updated ?? '') < opts.since) continue;
      if (opts.until && (item.updated ?? '') > opts.until) continue;
      const inProject = opts.project ? item.project === opts.project : true;
      const linkedToProject = opts.project ? (dist.get(ref) ?? dist.get(ref.split('#')[0])) !== undefined : false;
      if (opts.project && opts.strictProject && !inProject) continue;
      if (opts.project && !inProject && !linkedToProject && item.project) continue; // other project's knowledge stays out
      if (opts.person && !this.mentionsPerson(item, opts.person)) continue;

      const text = `${item.title}\n${item.heading ?? ''}\n${item.content}`.toLowerCase();
      const covered = qTerms.filter((t) => text.includes(t)).length;
      const coverage = qTerms.length ? covered / qTerms.length : 0;
      const lexical = c.bm ? 0.6 * (c.bm / maxBm) + 0.4 * coverage : 0;
      const sem = c.sem !== undefined ? clamp((c.sem - 0.25) / 0.55) : 0;
      const entityMatch = ent.neuronIds.includes(ref) || (ent.projects.length > 0 && !!item.project && ent.projects.includes(item.project)) || ent.names.some((n) => text.includes(n)) ? 1 : 0;
      const d = dist.get(ref) ?? dist.get(ref.split('#')[0]);
      const graph = d === undefined ? 0 : 1 / (1 + d);

      // Relevance gate.
      if (lexical === 0 && sem < 0.35 && !entityMatch) continue;
      // A single weak term hit in a multi-term query is noise unless it is one of the strongest lexical matches.
      if (qTerms.length > 1 && coverage < 0.34 && (c.bm ?? 0) / maxBm < 0.5 && sem < 0.35 && !entityMatch) continue;

      const ageDays = item.updated ? Math.max(0, (now - Date.parse(item.updated)) / 864e5) : 365;
      const signals: Signals = {
        lexical, semantic: sem, entity: entityMatch, graph,
        importance: (item.importance ?? 3) / 5, recency: Math.exp(-ageDays / 180), confidence: item.confidence ?? 0.7,
        source: SOURCE_QUALITY[item.sourceBy ?? 'user'] ?? 0.6, priority: ((item.priority ?? 0) + 2) / 4, penalty: 1,
      };
      if (item.status === 'superseded') signals.penalty *= 0.4;
      if (item.status === 'proposed') signals.penalty *= 0.6;
      if ((item.valid_to && Date.parse(item.valid_to) < now) || (item.expires && Date.parse(item.expires) < now)) signals.penalty *= 0.5;
      if (opts.project && inProject) signals.penalty *= 1.15;
      const raw = w.lexical * signals.lexical + w.semantic * signals.semantic + w.entity * signals.entity + w.graph * signals.graph
        + w.importance * signals.importance + w.recency * signals.recency + w.confidence * signals.confidence + w.source * signals.source + w.priority * signals.priority;
      const score = raw * signals.penalty;
      hits.push({ ref, kind: item.kind, title: item.title, heading: item.heading, snippet: snippet(item.content, qTerms), content: item.content, path: item.path,
        project: item.project, type: item.type, status: item.status, updated: item.updated, score: round(score), signals: roundAll(signals), why: explain(signals, coverage, d) });
    }
    hits.sort((a, b) => b.score - a.score);
    return { query, hits: hits.slice(0, limit), semantic, semanticError, candidates: cands.size, ms: Math.round(performance.now() - t0) };
  }

  /** Find entity neurons (person/project/org/place) and project slugs named in the query. */
  detectEntities(query: string, opts: SearchOptions) {
    const q = ` ${query.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ')} `;
    const neuronIds: string[] = [], names: string[] = [], projects: string[] = [];
    const rows = this.db.prepare(`SELECT id, title, project, aliases FROM neurons WHERE (type IN ('person','project','organization','place','concept') OR aliases IS NOT NULL) AND status = 'active'`).all() as any[];
    const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
    for (const r of rows) {
      // Titles need >= 3 chars; explicit aliases (e.g. "ML", "UK") may be 2 chars.
      const cands = [norm(String(r.title)), ...(r.aliases ? JSON.parse(r.aliases) : []).map((x: string) => norm(String(x)))];
      const hit = cands.find((t: string, i: number) => t.length >= (i === 0 ? 3 : 2) && q.includes(` ${t} `));
      if (hit) { neuronIds.push(r.id); names.push(hit); }
    }
    const projRows = this.db.prepare(`SELECT DISTINCT project FROM files WHERE project IS NOT NULL`).all() as any[];
    for (const p of projRows) {
      const slug = String(p.project);
      if (q.includes(` ${slug} `) || q.includes(` ${slug.replace(/-/g, ' ')} `)) projects.push(slug);
    }
    if (opts.project && !projects.includes(opts.project)) projects.push(opts.project);
    const seeds = [...neuronIds, ...projects.map((p) => `doc:projects/${p}/PROJECT.md`)];
    if (opts.person) { const p = this.db.prepare(`SELECT id FROM neurons WHERE id = ? OR lower(title) = lower(?)`).get(opts.person, opts.person) as any; if (p) seeds.push(p.id); }
    return { neuronIds, names, projects, seeds };
  }

  private mentionsPerson(item: Loaded, person: string): boolean {
    const p = person.toLowerCase();
    const id = (this.db.prepare(`SELECT id FROM neurons WHERE id = ? OR lower(title) = ?`).get(person, p) as any)?.id;
    return (item.people ?? []).some((x) => x.toLowerCase() === p || x === id) || (item.entity ?? '').toLowerCase() === p || item.ref === id
      || `${item.title} ${item.content}`.toLowerCase().includes(p);
  }

  load(ref: string): Loaded | undefined {
    if (ref.startsWith('doc:')) {
      const d = this.db.prepare('SELECT * FROM docs WHERE ref = ?').get(ref) as any;
      if (!d) return undefined;
      return { ref, kind: d.kind, title: d.title, heading: d.heading !== d.title ? d.heading : undefined, content: d.content, path: d.path, project: d.project, privacy: d.privacy, updated: d.updated, status: 'active' };
    }
    const n = this.db.prepare('SELECT * FROM neurons WHERE id = ?').get(ref) as any;
    if (!n) return undefined;
    const prov = n.provenance ? JSON.parse(n.provenance) : [];
    return { ref, kind: 'neuron', type: n.type, title: n.title, content: n.content, path: n.path, project: n.project, privacy: n.privacy, updated: n.updated,
      status: n.status, importance: n.importance, confidence: n.confidence, priority: n.priority, valid_to: n.valid_to, expires: n.expires,
      people: n.people ? JSON.parse(n.people) : [], entity: n.entity, sourceBy: prov[0]?.by };
  }
}

export interface Loaded { ref: string; kind: string; type?: string; title: string; heading?: string; content: string; path: string; project?: string | null; privacy?: string; updated?: string;
  status?: string; importance?: number; confidence?: number; priority?: number; valid_to?: string; expires?: string; people?: string[]; entity?: string; sourceBy?: string }

function snippet(content: string, qTerms: string[], len = 220): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  let pos = -1;
  for (const t of qTerms) { pos = lower.indexOf(t); if (pos >= 0) break; }
  const start = Math.max(0, pos - 60);
  return (start > 0 ? '…' : '') + flat.slice(start, start + len) + (flat.length > start + len ? '…' : '');
}

function explain(s: Signals, coverage: number, d?: number): string[] {
  const why: string[] = [];
  if (s.lexical > 0) why.push(`keyword match (${Math.round(coverage * 100)}% of terms)`);
  if (s.semantic > 0) why.push(`semantic similarity ${s.semantic.toFixed(2)}`);
  if (s.entity) why.push('mentions a named entity in the query');
  if (d !== undefined) why.push(d === 0 ? 'is the scoped entity' : `${d} hop(s) from scoped entity`);
  if (s.importance >= 0.8) why.push('high importance');
  if (s.penalty < 1) why.push('down-ranked (superseded/proposed/expired)');
  return why;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const round = (x: number) => Math.round(x * 1000) / 1000;
const roundAll = (s: Signals): Signals => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, round(v)])) as unknown as Signals;
