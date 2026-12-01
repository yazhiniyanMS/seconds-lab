import type { DatabaseSync } from 'node:sqlite';
import type { GraphQuery } from './query.ts';

/**
 * Evidence-based graph discovery. Every item comes from a deterministic query and carries the evidence
 * (counts, edges or text mentions) that produced it. No model is involved; "suggestion" items are labelled.
 */
export interface DiscoveryItem { ref: string; label: string; type?: string; evidence: string; refs?: string[] }
export interface DiscoverySection { key: string; title: string; kind: 'fact' | 'suggestion'; explanation: string; items: DiscoveryItem[] }

export function discover(db: DatabaseSync, gq: GraphQuery, opts: { limit?: number; project?: string } = {}): { sections: DiscoverySection[]; ms: number } {
  const t0 = performance.now();
  const L = Math.min(opts.limit ?? 12, 50);
  const deg = gq.degrees();
  const projWhere = opts.project ? `AND project = '${opts.project.replace(/[^a-z0-9-]/g, '')}'` : '';
  const active = db.prepare(`SELECT id, title, type, project, importance, updated, entity FROM neurons WHERE status = 'active' ${projWhere}`).all() as any[];
  const S: DiscoverySection[] = [];

  S.push({ key: 'hubs', title: 'Highly connected', kind: 'fact', explanation: 'Neurons with the most relationships.',
    items: [...active].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0)).filter((n) => (deg.get(n.id) ?? 0) > 0).slice(0, L)
      .map((n) => ({ ref: n.id, label: n.title, type: n.type, evidence: `${deg.get(n.id)} relationships` })) });

  S.push({ key: 'important', title: 'Important', kind: 'fact', explanation: 'Active neurons with importance 4–5.',
    items: active.filter((n) => n.importance >= 4).sort((a, b) => b.importance - a.importance || (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0)).slice(0, L)
      .map((n) => ({ ref: n.id, label: n.title, type: n.type, evidence: `importance ${n.importance}` })) });

  S.push({ key: 'recent', title: 'Recently updated', kind: 'fact', explanation: 'Most recently created or edited.',
    items: [...active].sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, L)
      .map((n) => ({ ref: n.id, label: n.title, type: n.type, evidence: `updated ${String(n.updated).slice(0, 10)}` })) });

  S.push({ key: 'orphans', title: 'Orphans', kind: 'fact', explanation: 'No relationships, no project and no entity: nothing connects to these.',
    items: active.filter((n) => !(deg.get(n.id) ?? 0) && !n.project && !n.entity && !['preference', 'identity'].includes(n.type)).slice(0, L)
      .map((n) => ({ ref: n.id, label: n.title, type: n.type, evidence: '0 relationships' })) });

  // Weakly connected components over confirmed + proposed edges between neurons.
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; let c = x; while (c !== r) { const nx = parent.get(c)!; parent.set(c, r); c = nx; } return r; };
  for (const n of active) parent.set(n.id, n.id);
  for (const e of db.prepare(`SELECT src, dst_ref FROM edges WHERE dst_ref IS NOT NULL`).iterate() as any) {
    if (parent.has(e.src) && parent.has(e.dst_ref)) { const a = find(e.src), b = find(e.dst_ref); if (a !== b) parent.set(a, b); }
  }
  const comps = new Map<string, string[]>();
  for (const n of active) { if (!(deg.get(n.id) ?? 0)) continue; const r = find(n.id); comps.set(r, [...(comps.get(r) ?? []), n.id]); }
  const sorted = [...comps.values()].sort((a, b) => b.length - a.length);
  const byId = new Map(active.map((n) => [n.id, n]));
  S.push({ key: 'clusters', title: 'Weakly connected clusters', kind: 'fact',
    explanation: `${sorted.length} connected group(s); largest has ${sorted[0]?.length ?? 0} neurons. Small groups disconnected from the main body are listed.`,
    items: sorted.slice(1).filter((c) => c.length <= 12).slice(0, L).map((c) => {
      const top = c.map((id) => byId.get(id)).sort((a, b) => b.importance - a.importance)[0];
      return { ref: top.id, label: top.title, type: top.type, evidence: `isolated group of ${c.length}`, refs: c };
    }) });

  // People who share projects.
  const people = db.prepare(`SELECT id, title FROM neurons WHERE type = 'person' AND status = 'active'`).all() as any[];
  // person -> projects, built in three indexed passes instead of one scan per person.
  const projOf = new Map<string, Set<string>>(people.map((p) => [p.id, new Set<string>()]));
  const byName = new Map(people.map((p) => [String(p.title).toLowerCase(), p.id]));
  const addP = (pid: string | undefined, proj: string) => { if (pid && projOf.has(pid)) projOf.get(pid)!.add(proj); };
  for (const r of db.prepare(`SELECT n.project, x.value AS who FROM neurons n, json_each(COALESCE(n.people,'[]')) x WHERE n.project IS NOT NULL`).iterate() as any)
    addP(projOf.has(r.who) ? r.who : byName.get(String(r.who).toLowerCase()), r.project);
  for (const r of db.prepare(`SELECT e.src AS pid, n.project FROM edges e JOIN neurons p ON p.id = e.src AND p.type = 'person' JOIN neurons n ON n.id = e.dst_ref WHERE n.project IS NOT NULL`).iterate() as any) addP(r.pid, r.project);
  for (const r of db.prepare(`SELECT e.dst_ref AS pid, n.project FROM edges e JOIN neurons p ON p.id = e.dst_ref AND p.type = 'person' JOIN neurons n ON n.id = e.src WHERE n.project IS NOT NULL`).iterate() as any) addP(r.pid, r.project);
  const pairs: DiscoveryItem[] = [];
  for (let i = 0; i < people.length && pairs.length < L; i++) for (let k = i + 1; k < people.length && pairs.length < L; k++) {
    const shared = [...projOf.get(people[i].id)!].filter((x) => projOf.get(people[k].id)!.has(x));
    if (shared.length) pairs.push({ ref: people[i].id, label: `${people[i].title} & ${people[k].title}`, type: 'person', evidence: `shared project(s): ${shared.join(', ')}`, refs: [people[i].id, people[k].id] });
  }
  S.push({ key: 'shared-people', title: 'People with shared projects', kind: 'fact', explanation: 'Linked to neurons in the same project.', items: pairs });

  // Decisions connected to active tasks.
  const dt = db.prepare(`SELECT d.id did, d.title dt, t.id tid, t.title tt, e.rel FROM edges e JOIN neurons d ON d.id = e.src JOIN neurons t ON t.id = e.dst_ref
      WHERE d.type = 'decision' AND d.status = 'active' AND t.type = 'task' AND t.status = 'active'
    UNION ALL SELECT d.id, d.title, t.id, t.title, e.rel FROM edges e JOIN neurons t ON t.id = e.src JOIN neurons d ON d.id = e.dst_ref
      WHERE d.type = 'decision' AND d.status = 'active' AND t.type = 'task' AND t.status = 'active' LIMIT ?`).all(L) as any[];
  S.push({ key: 'decision-tasks', title: 'Decisions connected to current tasks', kind: 'fact', explanation: 'Active decision ↔ active task relationships.',
    items: dt.map((r) => ({ ref: r.did, label: r.dt, type: 'decision', evidence: `${r.rel} ↔ task "${r.tt}"`, refs: [r.did, r.tid] })) });

  // Missing relationships: a neuron's text names an entity (title or alias) it is not linked to.
  const ents = db.prepare(`SELECT id, title, aliases, type FROM neurons WHERE status = 'active' AND type IN ('person','project','organization','place','concept') AND length(title) >= 4 ORDER BY importance DESC LIMIT 300`).all() as any[];
  const missing: DiscoveryItem[] = [];
  const linked = db.prepare(`SELECT 1 FROM edges WHERE (src = ? AND dst_ref = ?) OR (src = ? AND dst_ref = ?) LIMIT 1`);
  for (const e of ents) {
    if (missing.length >= L) break;
    const phrase = `"${String(e.title).replace(/"/g, '')}"`;
    let hits: any[] = [];
    try { hits = db.prepare(`SELECT ref FROM fts WHERE fts MATCH ? AND kind = 'neuron' LIMIT 20`).all(`body : ${phrase}`) as any[]; } catch { continue; }
    for (const h of hits) {
      if (h.ref === e.id || missing.length >= L) continue;
      if (linked.get(h.ref, e.id, e.id, h.ref)) continue;
      const n = byId.get(h.ref) ?? (db.prepare('SELECT id, title, type FROM neurons WHERE id = ?').get(h.ref) as any);
      if (!n) continue;
      missing.push({ ref: h.ref, label: n.title, type: n.type, evidence: `mentions "${e.title}" (${e.type}) in its text but has no relationship to it`, refs: [h.ref, e.id] });
    }
  }
  S.push({ key: 'missing-links', title: 'Possible missing relationships', kind: 'suggestion', explanation: 'Text mentions of entity names without a link. Review before linking.', items: missing });

  // Knowledge gaps.
  const gaps: DiscoveryItem[] = [];
  for (const p of db.prepare(`SELECT DISTINCT project FROM files WHERE project IS NOT NULL`).all() as any[]) {
    const d = (db.prepare(`SELECT COUNT(*) c FROM neurons WHERE project = ? AND type = 'decision'`).get(p.project) as any).c;
    if (!d) gaps.push({ ref: `doc:projects/${p.project}/PROJECT.md`, label: p.project, type: 'project', evidence: 'project has no recorded decisions' });
  }
  for (const g of db.prepare(`SELECT id, title FROM neurons WHERE type = 'goal' AND status = 'active'`).all() as any[]) {
    if (!(deg.get(g.id) ?? 0)) gaps.push({ ref: g.id, label: g.title, type: 'goal', evidence: 'active goal with no linked tasks, projects or milestones' });
  }
  const unresolved = db.prepare(`SELECT dst, COUNT(*) c FROM edges WHERE dst_ref IS NULL AND origin = 'wikilink' GROUP BY dst ORDER BY c DESC LIMIT ?`).all(L) as any[];
  for (const u of unresolved) gaps.push({ ref: '', label: u.dst, evidence: `referenced ${u.c}× by [[wikilink]] but no such memory exists` });
  S.push({ key: 'gaps', title: 'Knowledge gaps', kind: 'fact', explanation: 'Projects without decisions, unconnected goals, referenced-but-missing concepts.', items: gaps.slice(0, L) });

  return { sections: S, ms: Math.round(performance.now() - t0) };
}
