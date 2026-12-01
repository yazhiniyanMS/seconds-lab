import type { DatabaseSync } from 'node:sqlite';
import { err } from '../core/errors.ts';

/**
 * Graph query layer for visualisation and exploration. Returns lightweight node/edge records only
 * (no content), bounded by node/edge/depth limits. Traversal uses a visited set, so cycles terminate.
 */

export interface GraphFilter {
  types?: string[];          // neuron types and/or doc kinds (manual, note, project, handoff)
  projects?: string[];
  people?: string[];         // person names or ids (matches people field, entity, or a link to the person)
  topics?: string[];
  tags?: string[];
  rels?: string[];           // relationship types to traverse/return
  minImportance?: number;
  minConfidence?: number;
  statuses?: string[];       // default: active + proposed
  since?: string; until?: string;   // on `updated`
  sources?: string[];        // provenance origin: user | agent | rule | import
  includeDocs?: boolean;     // include document nodes (default true)
}

export interface Limits { nodes?: number; edges?: number }

export interface GNode {
  id: string; label: string; kind: 'neuron' | string; type: string; project: string | null; importance: number; confidence: number;
  status: string; updated: string | null; degree: number; hop?: number; via?: string | null;
}
export interface GEdge { id: string; src: string; dst: string; rel: string; status: string; origin: string; editable: boolean; created: string | null; note: string | null }
export interface GraphResult { nodes: GNode[]; edges: GEdge[]; truncated: boolean; total?: number; ms: number }

const DOC_KINDS = ['manual', 'note', 'project', 'handoff'];
const DEFAULT_NODES = 300, MAX_NODES = 5000, DEFAULT_EDGES = 3000, MAX_EDGES = 30000, MAX_DEPTH = 4;
const edgeId = (e: { src: string; rel: string; dst: string }) => `${e.src}|${e.rel}|${e.dst}`;
const j = (xs: unknown[]) => JSON.stringify(xs);

export class GraphQuery {
  db: DatabaseSync;
  private degCache: { v: string; map: Map<string, number> } | null = null;
  constructor(db: DatabaseSync) { this.db = db; }

  limits(l: Limits = {}) {
    return { nodes: clampInt(l.nodes ?? DEFAULT_NODES, 1, MAX_NODES), edges: clampInt(l.edges ?? DEFAULT_EDGES, 0, MAX_EDGES) };
  }

  /** Index version: changes whenever any file is (re)indexed or removed. Used to invalidate caches. */
  version(): string {
    return (this.db.prepare(`SELECT COUNT(*) || ':' || COALESCE(MAX(indexed_at), '') AS v FROM files`).get() as any).v;
  }

  /** Degree of every node, computed in one pass and cached until the index changes. */
  degrees(): Map<string, number> {
    const v = this.version();
    if (this.degCache?.v === v) return this.degCache.map;
    const map = new Map<string, number>();
    for (const r of this.db.prepare(`SELECT ref, COUNT(*) c FROM (SELECT src AS ref FROM edges UNION ALL SELECT dst_ref AS ref FROM edges WHERE dst_ref IS NOT NULL) GROUP BY ref`).iterate() as any)
      map.set(r.ref, r.c);
    this.degCache = { v, map };
    return map;
  }

  /** SQL WHERE clause (on alias n = neurons) for a filter. */
  private neuronWhere(f: GraphFilter): { sql: string; args: any[] } {
    const w: string[] = [], a: any[] = [];
    const statuses = f.statuses?.length ? f.statuses : ['active', 'proposed'];
    w.push(`n.status IN (SELECT value FROM json_each(?))`); a.push(j(statuses));
    const types = f.types?.filter((t) => !DOC_KINDS.includes(t));
    if (f.types?.length) { w.push(`n.type IN (SELECT value FROM json_each(?))`); a.push(j(types ?? [])); }
    if (f.projects?.length) { w.push(`n.project IN (SELECT value FROM json_each(?))`); a.push(j(f.projects)); }
    if (f.minImportance) { w.push('n.importance >= ?'); a.push(f.minImportance); }
    if (f.minConfidence) { w.push('n.confidence >= ?'); a.push(f.minConfidence); }
    if (f.since) { w.push('n.updated >= ?'); a.push(f.since); }
    if (f.until) { w.push('n.updated <= ?'); a.push(f.until.length === 10 ? f.until + 'T99' : f.until); }
    if (f.sources?.length) { w.push(`json_extract(n.provenance, '$[0].by') IN (SELECT value FROM json_each(?))`); a.push(j(f.sources)); }
    for (const [field, vals] of [['tags', f.tags], ['topics', f.topics]] as const) if (vals?.length) {
      w.push(`EXISTS (SELECT 1 FROM json_each(COALESCE(n.${field}, '[]')) x WHERE lower(x.value) IN (SELECT lower(value) FROM json_each(?)))`); a.push(j(vals));
    }
    if (f.people?.length) {
      const ids = this.resolvePeople(f.people);
      w.push(`(EXISTS (SELECT 1 FROM json_each(COALESCE(n.people, '[]')) x WHERE lower(x.value) IN (SELECT lower(value) FROM json_each(?)) OR x.value IN (SELECT value FROM json_each(?)))
        OR lower(COALESCE(n.entity, '')) IN (SELECT lower(value) FROM json_each(?))
        OR n.id IN (SELECT value FROM json_each(?))
        OR EXISTS (SELECT 1 FROM edges e WHERE (e.src = n.id AND e.dst_ref IN (SELECT value FROM json_each(?))) OR (e.dst_ref = n.id AND e.src IN (SELECT value FROM json_each(?)))))`);
      a.push(j(f.people), j(ids), j(f.people), j(ids), j(ids), j(ids));
    }
    return { sql: w.join(' AND '), args: a };
  }

  private resolvePeople(people: string[]): string[] {
    return (this.db.prepare(`SELECT id FROM neurons WHERE type = 'person' AND (id IN (SELECT value FROM json_each(?)) OR lower(title) IN (SELECT lower(value) FROM json_each(?)))`)
      .all(j(people), j(people)) as any[]).map((r) => r.id);
  }

  private docsAllowed(f: GraphFilter) {
    if (f.includeDocs === false) return [] as string[];
    if (f.types?.length) return DOC_KINDS.filter((k) => f.types!.includes(k));
    if (f.people?.length || f.tags?.length || f.topics?.length || f.sources?.length || f.minConfidence) return [];
    return DOC_KINDS;
  }

  /** Does a ref pass the filter? Batched check returning the passing subset with node records. */
  nodes(refs: string[], f: GraphFilter = {}): Map<string, GNode> {
    const out = new Map<string, GNode>();
    if (!refs.length) return out;
    const deg = this.degrees();
    const nRefs = refs.filter((r) => !r.startsWith('doc:'));
    const dRefs = refs.filter((r) => r.startsWith('doc:')).map((r) => r.slice(4).split('#')[0]);
    if (nRefs.length) {
      const { sql, args } = this.neuronWhere(f);
      for (let i = 0; i < nRefs.length; i += 900) {
        const rows = this.db.prepare(`SELECT n.id, n.title, n.type, n.project, n.importance, n.confidence, n.status, n.updated FROM neurons n
          WHERE n.id IN (SELECT value FROM json_each(?)) AND ${sql}`).all(j(nRefs.slice(i, i + 900)), ...args) as any[];
        for (const r of rows) out.set(r.id, this.toNode(r, deg));
      }
    }
    const kinds = this.docsAllowed(f);
    if (dRefs.length && kinds.length) {
      const rows = this.db.prepare(`SELECT path, title, kind, project, updated FROM docs WHERE ord = 0 AND path IN (SELECT value FROM json_each(?)) AND kind IN (SELECT value FROM json_each(?))
        ${f.projects?.length ? 'AND project IN (SELECT value FROM json_each(?))' : ''}`).all(j([...new Set(dRefs)]), j(kinds), ...(f.projects?.length ? [j(f.projects)] : [])) as any[];
      for (const r of rows) {
        if (f.since && (r.updated ?? '') < f.since) continue;
        const id = `doc:${r.path}`;
        out.set(id, { id, label: r.title, kind: r.kind, type: r.kind, project: r.project, importance: r.kind === 'project' ? 5 : 3, confidence: 1, status: 'active', updated: r.updated, degree: deg.get(id) ?? 0 });
      }
    }
    return out;
  }

  private toNode(r: any, deg: Map<string, number>): GNode {
    return { id: r.id, label: r.title, kind: 'neuron', type: r.type, project: r.project, importance: r.importance ?? 3, confidence: r.confidence ?? 0.7, status: r.status, updated: r.updated, degree: deg.get(r.id) ?? 0 };
  }

  /** Edges among a node set (both endpoints present), filtered by relationship type, capped. */
  edgesAmong(ids: string[], f: GraphFilter = {}, max = DEFAULT_EDGES): { edges: GEdge[]; truncated: boolean } {
    if (!ids.length || max === 0) return { edges: [], truncated: false };
    const set = j(ids);
    const relSql = f.rels?.length ? 'AND rel IN (SELECT value FROM json_each(?))' : '';
    const rows = this.db.prepare(`SELECT src, rel, dst_ref AS dst, status, origin, created, note FROM edges
      WHERE src IN (SELECT value FROM json_each(?)) AND dst_ref IN (SELECT value FROM json_each(?)) ${relSql} LIMIT ?`)
      .all(set, set, ...(f.rels?.length ? [j(f.rels)] : []), max + 1) as any[];
    const seen = new Set<string>();
    const edges: GEdge[] = [];
    for (const r of rows) {
      const e = this.toEdge(r);
      if (seen.has(e.id) || e.src === e.dst) continue;
      seen.add(e.id); edges.push(e);
    }
    return { edges: edges.slice(0, max), truncated: rows.length > max };
  }

  private toEdge(r: any): GEdge {
    return { id: edgeId(r), src: r.src, dst: r.dst, rel: r.rel, status: r.status, origin: r.origin, editable: r.origin === 'frontmatter' && !r.src.startsWith('doc:'), created: r.created ?? null, note: r.note ?? null };
  }

  /** Default view: the most connected / important / recent nodes matching the filter. */
  overview(f: GraphFilter = {}, l: Limits = {}): GraphResult {
    const t0 = performance.now();
    const lim = this.limits(l);
    const { sql, args } = this.neuronWhere(f);
    const total = (this.db.prepare(`SELECT COUNT(*) c FROM neurons n WHERE ${sql}`).get(...args) as any).c as number;
    // Rank in SQL using the cached degree map via a temp ranking table would be heavier than this two-step:
    const deg = this.degrees();
    const cand = this.db.prepare(`SELECT n.id, n.title, n.type, n.project, n.importance, n.confidence, n.status, n.updated FROM neurons n WHERE ${sql}`).all(...args) as any[];
    const now = Date.now();
    const score = (r: any) => Math.log2(1 + (deg.get(r.id) ?? 0)) * 1.5 + (r.importance ?? 3) + 2 * Math.exp(-Math.max(0, now - Date.parse(r.updated ?? 0)) / (30 * 864e5));
    cand.sort((a, b) => score(b) - score(a));
    const nodes = new Map<string, GNode>();
    for (const r of cand.slice(0, lim.nodes)) nodes.set(r.id, this.toNode(r, deg));
    // Add project hub documents so clusters have anchors.
    const kinds = this.docsAllowed(f);
    if (kinds.includes('project') && nodes.size < lim.nodes) {
      const projs = [...new Set([...nodes.values()].map((n) => n.project).filter(Boolean))] as string[];
      for (const [k, v] of this.nodes(projs.map((p) => `doc:projects/${p}/PROJECT.md`), f)) if (nodes.size < lim.nodes) nodes.set(k, v);
    }
    const ids = [...nodes.keys()];
    const { edges, truncated } = this.edgesAmong(ids, f, lim.edges);
    return { nodes: [...nodes.values()], edges, truncated: truncated || total > nodes.size, total, ms: ms(t0) };
  }

  /**
   * Depth-limited BFS from `center`. Each hop keeps the highest-importance neighbours first until the node
   * limit is reached. Nodes that fail the filter are neither returned nor traversed (except the centre).
   */
  neighborhood(center: string, depth = 1, f: GraphFilter = {}, l: Limits = {}): GraphResult {
    const t0 = performance.now();
    const lim = this.limits(l);
    depth = clampInt(depth, 0, MAX_DEPTH);
    const centerRef = center.startsWith('doc:') ? `doc:${center.slice(4).split('#')[0]}` : center;
    const c = this.nodes([centerRef], { ...f, statuses: ['active', 'proposed', 'superseded', 'archived', 'expired'], types: undefined, projects: undefined, people: undefined, tags: undefined, topics: undefined, minImportance: undefined, minConfidence: undefined, since: undefined, until: undefined, sources: undefined, includeDocs: true }).get(centerRef);
    if (!c) throw err('NOT_FOUND', `No graph node ${center}`);
    const nodes = new Map<string, GNode>([[centerRef, { ...c, hop: 0, via: null }]]);
    let frontier = [centerRef];
    let truncated = false;
    const relSql = f.rels?.length ? 'AND rel IN (SELECT value FROM json_each(?))' : '';
    const relArgs = f.rels?.length ? [j(f.rels)] : [];
    for (let d = 1; d <= depth && frontier.length && !truncated; d++) {
      const fr = j(frontier);
      const rows = this.db.prepare(`SELECT src, dst_ref AS dst FROM edges WHERE dst_ref IS NOT NULL AND (src IN (SELECT value FROM json_each(?)) OR dst_ref IN (SELECT value FROM json_each(?))) ${relSql}`)
        .all(fr, fr, ...relArgs) as any[];
      const via = new Map<string, string>();
      const front = new Set(frontier);
      for (const r of rows) {
        const [from, to] = front.has(r.src) ? [r.src, r.dst] : [r.dst, r.src];
        if (!nodes.has(to) && !via.has(to)) via.set(to, from);
      }
      const passing = [...this.nodes([...via.keys()], f).values()].sort((a, b) => b.importance - a.importance || b.degree - a.degree);
      const next: string[] = [];
      for (const n of passing) {
        if (nodes.size >= lim.nodes) { truncated = true; break; }
        nodes.set(n.id, { ...n, hop: d, via: via.get(n.id) ?? null });
        next.push(n.id);
      }
      frontier = next;
    }
    const { edges, truncated: et } = this.edgesAmong([...nodes.keys()], f, lim.edges);
    return { nodes: [...nodes.values()], edges, truncated: truncated || et, ms: ms(t0) };
  }

  /** Project / person / topic brain: filtered views over the same graph. */
  scoped(kind: 'project' | 'person' | 'topic', value: string, f: GraphFilter = {}, l: Limits = {}): GraphResult & { center?: string } {
    const t0 = performance.now();
    const lim = this.limits(l);
    if (!value) throw err('VALIDATION', 'scope value required');
    let core: GraphResult, center: string | undefined;
    if (kind === 'project') {
      center = `doc:projects/${value}/PROJECT.md`;
      if (!this.db.prepare('SELECT 1 FROM docs WHERE path = ?').get(center.slice(4))) throw err('NO_SUCH_PROJECT', `Project not found: ${value}`);
      core = this.overview({ ...f, projects: [value] }, { nodes: Math.max(1, lim.nodes - 1), edges: lim.edges });
      const ids = new Set(core.nodes.map((n) => n.id));
      const hub = this.nodes([center], { includeDocs: true }).get(center);
      if (hub && !ids.has(center)) core.nodes.unshift(hub);
      // Bring in directly linked out-of-project nodes (people, shared concepts), within the limit.
      this.extendOneHop(core, { ...f, projects: undefined }, lim);
    } else if (kind === 'person') {
      const p = this.db.prepare(`SELECT id FROM neurons WHERE type = 'person' AND (id = ? OR lower(title) = lower(?))`).get(value, value) as any;
      if (!p) throw err('NOT_FOUND', `Person not found: ${value}`);
      center = p.id;
      const nb = this.neighborhood(p.id, 2, f, lim);
      const tagged = this.overview({ ...f, people: [value] }, { nodes: lim.nodes, edges: 0 });
      const map = new Map(nb.nodes.map((n) => [n.id, n]));
      for (const n of tagged.nodes) if (map.size < lim.nodes && !map.has(n.id)) map.set(n.id, { ...n, hop: 1, via: p.id });
      core = { nodes: [...map.values()], edges: this.edgesAmong([...map.keys()], f, lim.edges).edges, truncated: nb.truncated || tagged.truncated, ms: 0 };
    } else {
      const both = this.db.prepare(`SELECT n.id FROM neurons n WHERE EXISTS (SELECT 1 FROM json_each(COALESCE(n.topics,'[]')) x WHERE lower(x.value) = lower(?))
        OR EXISTS (SELECT 1 FROM json_each(COALESCE(n.tags,'[]')) x WHERE lower(x.value) = lower(?))`).all(value, value) as any[];
      const nodes = this.nodes(both.map((r) => r.id), f);
      const list = [...nodes.values()].sort((a, b) => b.importance - a.importance).slice(0, lim.nodes);
      core = { nodes: list, edges: this.edgesAmong(list.map((n) => n.id), f, lim.edges).edges, truncated: nodes.size > list.length, total: nodes.size, ms: 0 };
      this.extendOneHop(core, f, lim);
    }
    return { ...core, center, ms: ms(t0) };
  }

  private extendOneHop(g: GraphResult, f: GraphFilter, lim: { nodes: number; edges: number }) {
    if (g.nodes.length >= lim.nodes) return;
    const ids = g.nodes.map((n) => n.id);
    const have = new Set(ids);
    const rows = this.db.prepare(`SELECT src, dst_ref AS dst FROM edges WHERE dst_ref IS NOT NULL AND (src IN (SELECT value FROM json_each(?)) OR dst_ref IN (SELECT value FROM json_each(?)))`).all(j(ids), j(ids)) as any[];
    const extra = new Map<string, string>();
    for (const r of rows) { if (!have.has(r.src)) extra.set(r.src, r.dst); if (!have.has(r.dst)) extra.set(r.dst, r.src); }
    const add = [...this.nodes([...extra.keys()], f).values()].sort((a, b) => b.importance - a.importance);
    for (const n of add) { if (g.nodes.length >= lim.nodes) { g.truncated = true; break; } g.nodes.push({ ...n, hop: 1, via: extra.get(n.id) ?? null }); }
    g.edges = this.edgesAmong(g.nodes.map((n) => n.id), f, lim.edges).edges;
  }

  /** Fast suggestions: title/alias prefix and substring matches (no FTS), for type-ahead. */
  suggest(q: string, limit = 10): GNode[] {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const deg = this.degrees();
    const like = s.replace(/[%_\\]/g, '\\$&');
    const rows = this.db.prepare(`SELECT n.id, n.title, n.type, n.project, n.importance, n.confidence, n.status, n.updated,
        CASE WHEN lower(n.title) LIKE ? ESCAPE '\\' THEN 0 WHEN EXISTS (SELECT 1 FROM json_each(COALESCE(n.aliases,'[]')) x WHERE lower(x.value) LIKE ? ESCAPE '\\') THEN 1 ELSE 2 END AS rank
      FROM neurons n WHERE n.status IN ('active','proposed') AND (lower(n.title) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM json_each(COALESCE(n.aliases,'[]')) x WHERE lower(x.value) LIKE ? ESCAPE '\\'))
      ORDER BY rank, n.importance DESC, length(n.title) LIMIT ?`).all(`${like}%`, `${like}%`, `%${like}%`, `%${like}%`, limit) as any[];
    return rows.map((r) => this.toNode(r, deg));
  }

  /** Counts for filter UI. */
  facets() {
    const q = (sql: string) => this.db.prepare(sql).all() as { k: string; c: number }[];
    return {
      types: q(`SELECT type k, COUNT(*) c FROM neurons GROUP BY type ORDER BY c DESC`),
      docKinds: q(`SELECT kind k, COUNT(DISTINCT path) c FROM docs WHERE kind IN ('manual','note','project','handoff') GROUP BY kind`),
      statuses: q(`SELECT status k, COUNT(*) c FROM neurons GROUP BY status`),
      rels: q(`SELECT rel k, COUNT(*) c FROM edges GROUP BY rel ORDER BY c DESC`),
      projects: q(`SELECT project k, COUNT(*) c FROM neurons WHERE project IS NOT NULL GROUP BY project ORDER BY c DESC`),
      tags: q(`SELECT lower(x.value) k, COUNT(*) c FROM neurons n, json_each(COALESCE(n.tags,'[]')) x GROUP BY k ORDER BY c DESC LIMIT 200`),
      topics: q(`SELECT lower(x.value) k, COUNT(*) c FROM neurons n, json_each(COALESCE(n.topics,'[]')) x GROUP BY k ORDER BY c DESC LIMIT 200`),
      people: q(`SELECT title k, id c FROM neurons WHERE type = 'person' AND status = 'active' ORDER BY title LIMIT 500`),
      sources: q(`SELECT json_extract(provenance, '$[0].by') k, COUNT(*) c FROM neurons GROUP BY k`),
      totals: { neurons: (this.db.prepare('SELECT COUNT(*) c FROM neurons').get() as any).c, edges: (this.db.prepare('SELECT COUNT(*) c FROM edges').get() as any).c },
    };
  }
}

const clampInt = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(Number.isFinite(x) ? x : lo)));
const ms = (t0: number) => Math.round((performance.now() - t0) * 10) / 10;

/** Parse a filter from untrusted JSON (API). Unknown keys are dropped; arrays of strings only. */
export function parseFilter(raw: unknown): GraphFilter {
  if (!raw) return {};
  const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (typeof o !== 'object' || Array.isArray(o)) throw err('VALIDATION', 'filter must be an object');
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length < 200).slice(0, 200) : undefined);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v : undefined);
  const f = o as Record<string, unknown>;
  return { types: strs(f.types), projects: strs(f.projects), people: strs(f.people), topics: strs(f.topics), tags: strs(f.tags), rels: strs(f.rels),
    statuses: strs(f.statuses), sources: strs(f.sources), minImportance: num(f.minImportance), minConfidence: num(f.minConfidence),
    since: date(f.since), until: date(f.until), includeDocs: typeof f.includeDocs === 'boolean' ? f.includeDocs : undefined };
}
