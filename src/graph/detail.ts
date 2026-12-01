import { parseFrontmatter } from '../core/frontmatter.ts';
import { err } from '../core/errors.ts';
import type { Brain } from '../brain.ts';

/** Full detail for one graph node, fetched only when selected (graph queries never load content). */
export function nodeDetail(brain: Brain, ref: string) {
  const db = brain.db;
  const edgeRows = (id: string) => db.prepare(`SELECT src, rel, COALESCE(dst_ref, dst) AS dst, dst_ref, status, origin, created, note FROM edges WHERE src = ? OR dst_ref = ?`).all(id, id) as any[];
  const label = (r: string) => brain.graph.node(r)?.label ?? null;
  const rels = (id: string) => edgeRows(id).map((e) => {
    const out = e.src === id;
    const other = out ? e.dst : e.src;
    return { id: `${e.src}|${e.rel}|${e.dst}`, direction: out ? 'out' : 'in', rel: e.rel, other, otherLabel: label(other), otherType: brain.graph.node(other)?.type ?? null,
      resolved: !!e.dst_ref || !out, status: e.status, origin: e.origin, editable: e.origin === 'frontmatter' && out && !id.startsWith('doc:'), created: e.created, note: e.note };
  });
  if (ref.startsWith('doc:')) {
    const path = ref.slice(4).split('#')[0];
    const rows = db.prepare(`SELECT ref, title, heading, anchor, kind, project, updated, frontmatter, length(content) AS len FROM docs WHERE path = ? ORDER BY ord`).all(path) as any[];
    if (!rows.length) throw err('NOT_FOUND', `No document ${path}`);
    const fm = rows[0].frontmatter ? JSON.parse(rows[0].frontmatter) : {};
    const { body } = parseFrontmatter(brain.vault.read(path));
    return { kind: 'doc', ref: `doc:${path}`, path, title: rows[0].title, docKind: rows[0].kind, project: rows[0].project, updated: rows[0].updated,
      generated: !!fm.generated, last_verified: fm.last_verified, sources: Array.isArray(fm.sources) ? fm.sources.map((s: any) => s.path) : undefined,
      sections: rows.map((r) => ({ ref: r.ref, heading: r.heading, anchor: r.anchor, chars: r.len })), preview: body.slice(0, 1500), relationships: rels(`doc:${path}`) };
  }
  const n = brain.neurons.get(ref);
  const relationships = rels(ref);
  const manuals = relationships.filter((r) => String(r.other).startsWith('doc:') && ['manual'].includes(String(r.otherType)));
  const project = n.project ? { slug: n.project, ref: `doc:projects/${n.project}/PROJECT.md` } : null;
  return { kind: 'neuron', ref, neuron: n, relationships, manuals, project, history: brain.neurons.history(ref), degree: brain.gq.degrees().get(ref) ?? 0 };
}
