import type { DatabaseSync } from 'node:sqlite';

export interface GraphNode { id: string; label: string; kind: string; type?: string; project?: string | null; importance?: number; status?: string; degree: number }
export interface GraphEdge { src: string; dst: string; rel: string; status: string; origin: string }

/** Graph queries over the derived index. Neighbourhood-bounded: never returns the whole vault. */
export class Graph {
  db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  edgesOf(ref: string): GraphEdge[] {
    const docPrefix = ref.startsWith('doc:') ? ref.split('#')[0] : ref;
    return this.db.prepare(`SELECT src, COALESCE(dst_ref, dst) AS dst, rel, status, origin FROM edges
      WHERE src = ? OR dst_ref = ? OR dst_ref = ?`).all(docPrefix, ref, docPrefix) as any[];
  }

  /** BFS neighbourhood up to `depth` hops, capped at `limit` nodes (highest importance first at each hop). */
  neighborhood(center: string, depth = 1, limit = 60, opts: { includeProposed?: boolean; rels?: string[] } = {}) {
    const nodes = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];
    const edgeKeys = new Set<string>();
    let frontier = [center];
    const add = (id: string) => { if (!nodes.has(id)) { const n = this.node(id); if (n) nodes.set(id, n); } return nodes.has(id); };
    if (!add(center)) return { nodes: [], edges: [], truncated: false };
    let truncated = false;
    for (let d = 0; d < depth && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) {
        const es = this.edgesOf(id).filter((e) => (opts.includeProposed || e.status !== 'proposed') && (!opts.rels || opts.rels.includes(e.rel)));
        const ranked = es.map((e) => ({ e, other: e.src === id || e.src === id.split('#')[0] ? e.dst : e.src }))
          .map((x) => ({ ...x, n: this.node(x.other) })).filter((x) => x.n)
          .sort((a, b) => (b.n!.importance ?? 0) - (a.n!.importance ?? 0));
        for (const { e, other } of ranked) {
          if (!nodes.has(other)) {
            if (nodes.size >= limit) { truncated = true; continue; }
            add(other); next.push(other);
          }
          const k = `${e.src}|${e.rel}|${e.dst}`;
          if (!edgeKeys.has(k) && nodes.has(e.src.split('#')[0] === e.src ? e.src : e.src) && nodes.has(e.dst)) { edgeKeys.add(k); edges.push(e); }
          else if (!edgeKeys.has(k) && nodes.has(other)) { edgeKeys.add(k); edges.push(e); }
        }
      }
      frontier = next;
    }
    return { nodes: [...nodes.values()], edges, truncated };
  }

  node(ref: string): GraphNode | undefined {
    const deg = (r: string) => (this.db.prepare('SELECT COUNT(*) AS c FROM edges WHERE src = ? OR dst_ref = ?').get(r, r) as any).c as number;
    if (ref.startsWith('doc:')) {
      const path = ref.slice(4).split('#')[0];
      const d = this.db.prepare('SELECT title, kind, project FROM docs WHERE path = ? ORDER BY ord LIMIT 1').get(path) as any;
      if (!d) return undefined;
      return { id: `doc:${path}`, label: d.title, kind: d.kind, project: d.project, degree: deg(`doc:${path}`) };
    }
    const n = this.db.prepare('SELECT id, title, type, project, importance, status FROM neurons WHERE id = ?').get(ref) as any;
    if (!n) return undefined;
    return { id: n.id, label: n.title, kind: 'neuron', type: n.type, project: n.project, importance: n.importance, status: n.status, degree: deg(n.id) };
  }

  /** Shortest hop distance from any of `seeds` to each reachable ref (max depth). Used as a ranking signal. */
  distances(seeds: string[], maxDepth = 2): Map<string, number> {
    const dist = new Map<string, number>();
    let frontier = seeds.filter(Boolean);
    for (const s of frontier) dist.set(s, 0);
    for (let d = 1; d <= maxDepth && frontier.length; d++) {
      const next: string[] = [];
      for (const id of frontier) for (const e of this.edgesOf(id)) {
        if (e.status === 'proposed') continue;
        for (const o of [e.src, e.dst]) if (!dist.has(o)) { dist.set(o, d); next.push(o); }
      }
      frontier = next;
    }
    return dist;
  }

  stats() {
    const q = (s: string) => (this.db.prepare(s).get() as any).c as number;
    return {
      neurons: q('SELECT COUNT(*) c FROM neurons'), documents: q('SELECT COUNT(DISTINCT path) c FROM docs'),
      edges: q('SELECT COUNT(*) c FROM edges'), unresolved: q('SELECT COUNT(*) c FROM edges WHERE dst_ref IS NULL'),
      proposed_edges: q("SELECT COUNT(*) c FROM edges WHERE status = 'proposed'"),
    };
  }
}
