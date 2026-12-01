import type { DatabaseSync } from 'node:sqlite';
import type { Graph } from '../neurons/graph.ts';
import type { EmbeddingIndex } from './embeddings.ts';
import type { Privacy } from '../security/permissions.ts';
import { parseQuery, ftsExpression, type ParsedQuery } from './query.ts';

export type RetrievalMode = 'hybrid' | 'keyword' | 'semantic';

export interface SearchOptions {
  limit?: number;
  offset?: number;
  mode?: RetrievalMode;
  disable?: ('lexical' | 'semantic' | 'entity' | 'graph')[];   // modular: switch individual retrievers off
  kinds?: string[];            // neuron | manual | note | project | handoff
  types?: string[];            // neuron types
  project?: string;            // restrict to project (plus unscoped items that are graph-linked to it)
  strictProject?: boolean;     // only items inside the project
  person?: string;             // person name or id: filters by people/entity/mention
  tags?: string[]; topics?: string[]; sources?: string[]; statuses?: string[];
  since?: string; until?: string;
  privacy?: Privacy[];
  includeProposed?: boolean;
  includeSuperseded?: boolean;
  includeArchived?: boolean;
  exclude?: string[];          // refs to exclude
  explain?: boolean;
}

export interface Signals { lexical: number; semantic: number; title: number; entity: number; alias: number; graph: number; importance: number; recency: number; confidence: number; source: number; priority: number; penalty: number }
export interface Hit {
  ref: string; kind: string; title: string; heading?: string; hierarchy?: string[]; snippet: string; highlights: [number, number][]; content: string; path: string;
  lines?: [number, number]; project?: string | null; type?: string; status?: string; confidence?: number; updated?: string; score: number; signals: Signals; why: string[];
  conflicts?: { ref: string; title: string }[]; unconfirmed?: boolean;
}

export interface SearchResult {
  query: string; parsed: ParsedQuery; hits: Hit[]; total: number; offset: number; mode: RetrievalMode;
  semantic: 'active' | 'disabled' | 'error' | 'off'; semanticError?: string; semanticCoverage?: { embedded: number; total: number };
  entities: { id: string; name: string; via: 'title' | 'alias' }[]; candidates: number; ms: number; cached: boolean;
}

const SOURCE_QUALITY: Record<string, number> = { user: 1, import: 0.8, agent: 0.6, rule: 0.5 };
/** Durable knowledge does not fade with age; transient records do (docs/RETRIEVAL_ARCHITECTURE.md). */
const DURABLE = new Set(['decision', 'preference', 'identity', 'concept', 'lesson', 'person', 'project', 'organization', 'technical', 'constraint', 'procedure', 'goal', 'manual', 'project-doc']);
const TRANSIENT_HALF_LIFE_DAYS = 45, DEFAULT_HALF_LIFE_DAYS = 180;
/** Semantic-only candidates must be within this cosine distance of the query's best match. */
const SEM_MARGIN = 0.12;

/**
 * Hybrid retrieval. Candidates come from independent retrievers (FTS5 BM25, local vector similarity, entity/alias
 * matching) and are re-ranked with metadata and graph signals. Items with no lexical, semantic or entity relevance
 * are never returned, so unrelated queries return nothing.
 */
export class Search {
  db: DatabaseSync;
  graph: Graph;
  weights: Record<string, number>;
  embeddings: EmbeddingIndex | null;
  private cache = new Map<string, SearchResult>();
  cacheStats = { hits: 0, misses: 0 };
  constructor(db: DatabaseSync, graph: Graph, weights: Record<string, number>, embeddings: EmbeddingIndex | null = null) {
    this.db = db; this.graph = graph; this.weights = weights; this.embeddings = embeddings;
  }

  private version(): string {
    return (this.db.prepare(`SELECT COUNT(*) || ':' || COALESCE(MAX(indexed_at), '') AS v FROM files`).get() as any).v + ':' + (this.db.prepare('SELECT COUNT(*) c FROM embeddings').get() as any).c;
  }

  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const key = JSON.stringify([query, opts, this.version()]);
    const c = this.cache.get(key);
    if (c) { this.cacheStats.hits++; return { ...c, cached: true }; }
    this.cacheStats.misses++;
    const r = await this.run(query, opts);
    // Results computed while the semantic retriever failed are not cached (it may recover).
    if (r.semantic !== 'error') { if (this.cache.size > 300) this.cache.clear(); this.cache.set(key, r); }
    return r;
  }

  private async run(query: string, opts: SearchOptions): Promise<SearchResult> {
    const t0 = performance.now();
    const mode: RetrievalMode = opts.mode ?? 'hybrid';
    const off = new Set(opts.disable ?? []);
    if (mode === 'keyword') off.add('semantic');
    if (mode === 'semantic') off.add('lexical');
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 100);
    const offset = Math.max(0, Math.min(opts.offset ?? 0, 1000));
    const pq = parseQuery(query);
    const f = pq.filters;
    // Inline filters merge with option filters.
    const types = [...(opts.types ?? []), ...(f.type ?? [])];
    const kinds = [...(opts.kinds ?? []), ...(f.kind ?? [])];
    const project = opts.project ?? f.project?.[0];
    const person = opts.person ?? f.person?.[0];
    const tags = [...(opts.tags ?? []), ...(f.tag ?? [])].map((x) => x.toLowerCase());
    const topics = [...(opts.topics ?? []), ...(f.topic ?? [])].map((x) => x.toLowerCase());
    const sources = [...(opts.sources ?? []), ...(f.source ?? [])];
    const statuses = [...(opts.statuses ?? []), ...(f.status ?? [])];
    const is = new Set(f.is ?? []);
    const since = opts.since ?? f.since, until = opts.until ?? f.until;
    const privacy = new Set(opts.privacy ?? ['public', 'normal']);
    const cands = new Map<string, { bm?: number; sem?: number }>();
    const qTerms = pq.terms;

    // 1. Lexical retriever (FTS5 BM25, porter stemming). Column weights: title 5, body 1, tags 2.
    const expr = ftsExpression(pq);
    if (!off.has('lexical') && expr) {
      try {
        const rows = this.db.prepare(`SELECT ref, bm25(fts, 0, 0, 5.0, 1.0, 2.0) AS bm FROM fts WHERE fts MATCH ? ORDER BY bm LIMIT 400`).all(expr) as { ref: string; bm: number }[];
        for (const r of rows) cands.set(r.ref, { bm: -r.bm });
      } catch { /* malformed after sanitising is not expected; treat as no lexical hits */ }
    }
    // 2. Semantic retriever (optional, local).
    let semantic: SearchResult['semantic'] = this.embeddings ? (off.has('semantic') ? 'off' : 'active') : 'disabled';
    let semanticError: string | undefined;
    const cal = this.embeddings?.provider.calibration ?? { floor: 0.3, high: 0.7 };
    if (this.embeddings && !off.has('semantic') && pq.text) {
      try {
        const sims = await this.embeddings.query(pq.text, 150);
        const best = Math.max(0, ...sims.values());
        for (const [ref, s] of sims) {
          // Absolute floor (calibrated per model) and relative margin to the best match for this query.
          if (s <= cal.floor || s < best - SEM_MARGIN) continue;
          cands.set(ref, { ...(cands.get(ref) ?? {}), sem: s });
        }
      } catch (e) { semantic = 'error'; semanticError = (e as Error).message; }
    }
    // 3. Entity/alias retriever.
    const ent = off.has('entity') ? { neuronIds: [], names: [], projects: [], seeds: [], matches: [] as SearchResult['entities'] } : this.detectEntities(pq.text || query, { project, person });
    for (const id of ent.neuronIds) if (!cands.has(id)) cands.set(id, {});
    // Relationship traversal: direct neighbours of entities named in the query become candidates (bounded).
    const neighbourOf = new Map<string, string>();
    if (!off.has('graph') && ent.neuronIds.length) {
      const rows = this.db.prepare(`SELECT e.src, e.dst_ref, n.importance FROM edges e JOIN neurons n ON n.id = CASE WHEN e.src IN (SELECT value FROM json_each(?)) THEN e.dst_ref ELSE e.src END
        WHERE e.status = 'confirmed' AND e.dst_ref IS NOT NULL AND (e.src IN (SELECT value FROM json_each(?)) OR e.dst_ref IN (SELECT value FROM json_each(?))) AND n.status = 'active'
        ORDER BY n.importance DESC LIMIT 20`).all(JSON.stringify(ent.neuronIds), JSON.stringify(ent.neuronIds), JSON.stringify(ent.neuronIds)) as any[];
      for (const r of rows) {
        const [named, other] = ent.neuronIds.includes(r.src) ? [r.src, r.dst_ref] : [r.dst_ref, r.src];
        if (other && !ent.neuronIds.includes(other)) { neighbourOf.set(other, named); if (!cands.has(other)) cands.set(other, {}); }
      }
    }
    // Browse mode: filters but no words (e.g. "type:decision since:2026-11-24") lists what matches the filters, newest first.
    const browse = !pq.text.trim() && !pq.terms.length && !pq.prefixes.length && !!(types.length || kinds.length || project || person || tags.length || topics.length || sources.length || statuses.length || since || until || is.size);
    if (browse) {
      const neuronOk = !kinds.length || kinds.includes('neuron');
      if (neuronOk) for (const r of this.db.prepare(`SELECT id FROM neurons ${types.length ? 'WHERE type IN (SELECT value FROM json_each(?))' : ''} ORDER BY updated DESC LIMIT 1000`).all(...(types.length ? [JSON.stringify(types)] : [])) as any[]) if (!cands.has(r.id)) cands.set(r.id, {});
      if (!types.length && (!kinds.length || kinds.some((k) => k !== 'neuron'))) for (const r of this.db.prepare(`SELECT ref FROM docs ${kinds.length ? 'WHERE kind IN (SELECT value FROM json_each(?))' : ''} ORDER BY updated DESC LIMIT 1000`).all(...(kinds.length ? [JSON.stringify(kinds)] : [])) as any[]) if (!cands.has(r.ref)) cands.set(r.ref, {});
    }
    const dist = !off.has('graph') && ent.seeds.length ? this.graph.distances(ent.seeds, 2) : new Map<string, number>();
    const excludeTerms = pq.excludes.map((x) => x.toLowerCase());

    const maxBm = Math.max(1e-9, ...[...cands.values()].map((x) => x.bm ?? 0));
    const now = Date.now();
    const w = this.weights;
    const hits: Hit[] = [];
    const exclude = new Set(opts.exclude ?? []);
    const qText = pq.text.toLowerCase().trim();

    for (const [ref, cand] of cands) {
      if (exclude.has(ref)) continue;
      const item = this.load(ref);
      if (!item) continue;
      if (!privacy.has((item.privacy ?? 'normal') as Privacy)) continue;
      if (kinds.length && !kinds.includes(item.kind)) continue;
      if (types.length && (item.kind !== 'neuron' || !types.includes(item.type ?? ''))) continue;
      const st = item.status ?? 'active';
      if (statuses.length) { if (!statuses.includes(st)) continue; }
      else {
        if (st === 'archived' && !opts.includeArchived && !is.has('archived')) continue;
        if (st === 'proposed' && !opts.includeProposed && !is.has('proposed')) continue;
        if (st === 'superseded' && !opts.includeSuperseded && !is.has('superseded')) continue;
      }
      if (since && (item.updated ?? '') < since) continue;
      if (until && (item.updated ?? '') > (until.length <= 10 ? until + 'T99' : until)) continue;
      if (tags.length && !(item.tags ?? []).some((t) => tags.includes(t.toLowerCase()))) continue;
      if (topics.length && !(item.topics ?? []).some((t) => topics.includes(t.toLowerCase()))) continue;
      if (sources.length && !sources.includes(item.sourceBy ?? 'user')) continue;
      const inProject = project ? item.project === project : true;
      const linkedToProject = project ? (dist.get(ref) ?? dist.get(ref.split('#')[0])) !== undefined : false;
      if (project && opts.strictProject && !inProject) continue;
      if (project && !inProject && !linkedToProject && item.project) continue; // other project's knowledge stays out
      if (person && !this.mentionsPerson(item, person)) continue;

      const text = `${item.title}\n${item.heading ?? ''}\n${item.content}`.toLowerCase();
      if (excludeTerms.some((x) => text.includes(x))) continue;
      const covered = qTerms.filter((t) => text.includes(t)).length + pq.prefixes.filter((p) => new RegExp(`\\b${escapeRe(p)}`).test(text)).length;
      const nTerms = qTerms.length + pq.prefixes.length;
      const coverage = nTerms ? covered / nTerms : 0;
      // Lexical strength scales with how much of the query matched, so one common word cannot dominate.
      const lexical = cand.bm ? (0.6 * (cand.bm / maxBm) + 0.4 * coverage) * (0.5 + 0.5 * coverage) : 0;
      const sem = cand.sem !== undefined ? clamp((cand.sem - cal.floor) / (cal.high - cal.floor)) : 0;
      const title = item.title.toLowerCase();
      const titleSig = qText && (title === qText || (qText.length >= 4 && title.includes(qText))) ? 1 : nTerms && qTerms.length && qTerms.every((t) => title.includes(t)) ? 0.6 : 0;
      const entMatch = ent.matches.find((m) => m.id === ref);
      const alias = entMatch?.via === 'alias' ? 1 : 0;
      const entityMatch = entMatch || (ent.projects.length > 0 && !!item.project && ent.projects.includes(item.project)) || ent.names.some((n) => text.includes(n)) ? 1 : 0;
      const d = dist.get(ref) ?? dist.get(ref.split('#')[0]);
      const graph = d === undefined ? 0 : 1 / (1 + d);

      // Relevance gate. Direct neighbours of a named entity are relevant through the relationship itself.
      const viaEntity = neighbourOf.get(ref);
      if (!browse && lexical === 0 && sem === 0 && !entityMatch && !viaEntity) continue;
      if (nTerms > 1 && coverage < 0.34 && (cand.bm ?? 0) / maxBm < 0.5 && sem < 0.35 && !entityMatch && !titleSig && !viaEntity) continue;
      // Long queries matching only a small fraction of their terms need corroboration (semantic, entity or title).
      if (nTerms >= 4 && coverage < 0.3 && sem === 0 && !entityMatch && !titleSig && !viaEntity) continue;

      const ageDays = item.updated ? Math.max(0, (now - Date.parse(item.updated)) / 864e5) : 365;
      const durable = DURABLE.has(item.type ?? item.kind);
      const halfLife = ['task', 'observation', 'event', 'meeting', 'handoff'].includes(item.type ?? item.kind) ? TRANSIENT_HALF_LIFE_DAYS : DEFAULT_HALF_LIFE_DAYS;
      const signals: Signals = {
        lexical, semantic: sem, title: titleSig, entity: entityMatch, alias, graph,
        importance: (item.importance ?? 3) / 5, recency: durable ? Math.max(0.8, Math.pow(0.5, ageDays / halfLife)) : Math.pow(0.5, ageDays / halfLife),
        confidence: item.confidence ?? 0.7, source: SOURCE_QUALITY[item.sourceBy ?? 'user'] ?? 0.6, priority: ((item.priority ?? 0) + 2) / 4, penalty: 1,
      };
      if (st === 'superseded') signals.penalty *= 0.4;
      if (st === 'proposed') signals.penalty *= 0.6;
      if (st === 'archived') signals.penalty *= 0.3;
      if ((item.valid_to && Date.parse(item.valid_to) < now) || (item.expires && Date.parse(item.expires) < now)) signals.penalty *= 0.5;
      if (project && inProject) signals.penalty *= 1.15;
      const raw = (w.lexical ?? 0.45) * signals.lexical + (w.semantic ?? 0.25) * signals.semantic + (w.title ?? 0.15) * signals.title + (w.entity ?? 0.15) * signals.entity
        + (w.alias ?? 0.05) * signals.alias + (w.graph ?? 0.1) * signals.graph + (w.importance ?? 0.1) * signals.importance + (w.recency ?? 0.05) * signals.recency
        + (w.confidence ?? 0.05) * signals.confidence + (w.source ?? 0.03) * signals.source + (w.priority ?? 0.05) * signals.priority;
      const score = raw * signals.penalty;
      const { snippet, highlights } = makeSnippet(item.content, [...qTerms, ...pq.prefixes, ...pq.phrases.map((p) => p.toLowerCase())]);
      hits.push({ ref, kind: item.kind, title: item.title, heading: item.heading, hierarchy: item.hierarchy, snippet, highlights, content: item.content, path: item.path,
        lines: item.lines, project: item.project, type: item.type, status: st, confidence: item.confidence, updated: item.updated, score: round(score), signals: roundAll(signals),
        why: viaEntity ? [`directly related to "${this.titleOf(viaEntity)}" named in the query`, ...explain(signals, coverage, d, st, cand.sem)] : browse ? ['matches the filters (no search words; newest first)', ...explain(signals, coverage, d, st, cand.sem)] : explain(signals, coverage, d, st, cand.sem), unconfirmed: st === 'proposed' || (item.confidence ?? 1) < 0.6 || undefined });
    }
    hits.sort((a, b) => b.score - a.score);
    const page = hits.slice(offset, offset + limit);
    this.attachConflicts(page);
    return { query, parsed: pq, hits: page, total: hits.length, offset, mode, semantic, semanticError, semanticCoverage: this.embeddings && semantic !== 'off' ? this.embeddings.coverage() : undefined,
      entities: ent.matches, candidates: cands.size, ms: Math.round(performance.now() - t0), cached: false };
  }

  private titleOf(id: string): string { return (this.db.prepare('SELECT title FROM neurons WHERE id = ?').get(id) as any)?.title ?? id; }

  /** Mark hits that participate in an explicit `contradicts` relationship with another active neuron. */
  private attachConflicts(hits: Hit[]) {
    const ids = hits.filter((h) => h.kind === 'neuron').map((h) => h.ref);
    if (!ids.length) return;
    const rows = this.db.prepare(`SELECT e.src, e.dst_ref, a.title AS st, b.title AS dt FROM edges e JOIN neurons a ON a.id = e.src JOIN neurons b ON b.id = e.dst_ref
      WHERE e.rel = 'contradicts' AND a.status = 'active' AND b.status = 'active' AND (e.src IN (SELECT value FROM json_each(?)) OR e.dst_ref IN (SELECT value FROM json_each(?)))`).all(JSON.stringify(ids), JSON.stringify(ids)) as any[];
    for (const h of hits) {
      const c = rows.filter((r) => r.src === h.ref || r.dst_ref === h.ref).map((r) => (r.src === h.ref ? { ref: r.dst_ref, title: r.dt } : { ref: r.src, title: r.st }));
      if (c.length) { h.conflicts = c; h.why.push(`contradicted by ${c.length} memory(ies)`); }
    }
  }

  /** Find entity neurons (title or alias) and project slugs named in the query. */
  detectEntities(query: string, opts: { project?: string; person?: string } = {}) {
    const q = ` ${query.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ')} `;
    const neuronIds: string[] = [], names: string[] = [], projects: string[] = [];
    const matches: SearchResult['entities'] = [];
    const rows = this.db.prepare(`SELECT id, title, project, aliases FROM neurons WHERE (type IN ('person','project','organization','place','concept') OR aliases IS NOT NULL) AND status = 'active'`).all() as any[];
    const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim();
    for (const r of rows) {
      // Titles need >= 3 chars; explicit aliases (e.g. "ML", "UK") may be 2 chars.
      const cands = [norm(String(r.title)), ...(r.aliases ? JSON.parse(r.aliases) : []).map((x: string) => norm(String(x)))];
      const i = cands.findIndex((t: string, k: number) => t.length >= (k === 0 ? 3 : 2) && q.includes(` ${t} `));
      if (i >= 0) { neuronIds.push(r.id); names.push(cands[i]); matches.push({ id: r.id, name: r.title, via: i === 0 ? 'title' : 'alias' }); }
    }
    const projRows = this.db.prepare(`SELECT DISTINCT project FROM files WHERE project IS NOT NULL`).all() as any[];
    for (const p of projRows) {
      const slug = String(p.project);
      if (q.includes(` ${slug} `) || q.includes(` ${slug.replace(/-/g, ' ')} `)) projects.push(slug);
    }
    if (opts.project && !projects.includes(opts.project)) projects.push(opts.project);
    const seeds = [...neuronIds, ...projects.map((p) => `doc:projects/${p}/PROJECT.md`)];
    if (opts.person) { const p = this.db.prepare(`SELECT id FROM neurons WHERE id = ? OR lower(title) = lower(?)`).get(opts.person, opts.person) as any; if (p) seeds.push(p.id); }
    return { neuronIds, names, projects, seeds, matches };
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
      const fm = d.ord === 0 && d.frontmatter ? JSON.parse(d.frontmatter) : {};
      return { ref, kind: d.kind, type: d.kind === 'project' ? 'project-doc' : d.kind, title: d.title, heading: d.heading !== d.title ? d.heading : undefined, hierarchy: d.hierarchy ? JSON.parse(d.hierarchy) : undefined,
        content: d.content, path: d.path, project: d.project, privacy: d.privacy, updated: d.updated, status: 'active', lines: d.start_line ? [d.start_line, d.end_line] : undefined,
        tags: Array.isArray(fm.tags) ? fm.tags : [] };
    }
    const n = this.db.prepare('SELECT * FROM neurons WHERE id = ?').get(ref) as any;
    if (!n) return undefined;
    const prov = n.provenance ? JSON.parse(n.provenance) : [];
    return { ref, kind: 'neuron', type: n.type, title: n.title, content: n.content, path: n.path, project: n.project, privacy: n.privacy, updated: n.updated,
      status: n.status, importance: n.importance, confidence: n.confidence, priority: n.priority, valid_to: n.valid_to, expires: n.expires,
      people: n.people ? JSON.parse(n.people) : [], tags: n.tags ? JSON.parse(n.tags) : [], topics: n.topics ? JSON.parse(n.topics) : [], entity: n.entity, sourceBy: prov[0]?.by };
  }
}

export interface Loaded { ref: string; kind: string; type?: string; title: string; heading?: string; hierarchy?: string[]; content: string; path: string; project?: string | null; privacy?: string; updated?: string;
  status?: string; importance?: number; confidence?: number; priority?: number; valid_to?: string; expires?: string; people?: string[]; tags?: string[]; topics?: string[]; entity?: string; sourceBy?: string; lines?: [number, number] }

/** Snippet around the first match with highlight ranges (character offsets into the snippet). */
export function makeSnippet(content: string, needles: string[], len = 240): { snippet: string; highlights: [number, number][] } {
  const flat = content.replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  let pos = -1;
  for (const t of needles) { const i = lower.indexOf(t); if (i >= 0 && (pos < 0 || i < pos)) pos = i; }
  const start = Math.max(0, pos - 60);
  const prefix = start > 0 ? '…' : '';
  const body = flat.slice(start, start + len);
  const snippet = prefix + body + (flat.length > start + len ? '…' : '');
  const hl: [number, number][] = [];
  const sl = snippet.toLowerCase();
  for (const t of needles) {
    if (t.length < 2) continue;
    let i = sl.indexOf(t);
    while (i >= 0 && hl.length < 40) {
      // Extend to the end of the word so stems highlight whole words.
      let e = i + t.length; while (e < sl.length && /[\p{L}\p{N}_]/u.test(sl[e])) e++;
      if ((i === 0 || !/[\p{L}\p{N}_]/u.test(sl[i - 1]))) hl.push([i, e]);
      i = sl.indexOf(t, e);
    }
  }
  hl.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const h of hl) { const l = merged[merged.length - 1]; if (l && h[0] <= l[1]) l[1] = Math.max(l[1], h[1]); else merged.push([...h]); }
  return { snippet, highlights: merged };
}

function explain(s: Signals, coverage: number, d: number | undefined, status: string, cos?: number): string[] {
  const why: string[] = [];
  if (s.title >= 1) why.push('title matches the query');
  if (s.lexical > 0) why.push(`keyword match (${Math.round(coverage * 100)}% of terms)`);
  if (s.semantic > 0) why.push(`semantic similarity ${cos?.toFixed(2)}`);
  if (s.alias) why.push('alias of a named entity in the query');
  else if (s.entity) why.push('mentions a named entity in the query');
  if (d !== undefined) why.push(d === 0 ? 'is the scoped entity' : `${d} hop(s) from scoped entity`);
  if (s.importance >= 0.8) why.push('high importance');
  if (status === 'proposed') why.push('unconfirmed (proposed)');
  if (status === 'superseded') why.push('historical (superseded)');
  if (s.penalty < 1 && status === 'active') why.push('down-ranked (expired/out of validity)');
  return why;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const round = (x: number) => Math.round(x * 1000) / 1000;
const roundAll = (s: Signals): Signals => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, round(v)])) as unknown as Signals;
