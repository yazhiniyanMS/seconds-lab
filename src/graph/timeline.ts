import type { DatabaseSync } from 'node:sqlite';

/**
 * Knowledge evolution: events derived from current records (creation, edits, supersession, links added,
 * decisions, milestones, session handoffs). Historical versions are NOT materialised as nodes; they stay in
 * system/history and are reachable from a neuron's detail panel.
 */
export type EventKind = 'created' | 'updated' | 'superseded' | 'decision' | 'milestone' | 'link' | 'handoff';
export interface TimelineEvent { at: string; kind: EventKind; ref: string; label: string; type?: string; project?: string | null; detail?: string }

export function timeline(db: DatabaseSync, opts: { since?: string; until?: string; project?: string; kinds?: EventKind[]; limit?: number; bucket?: 'day' | 'week' | 'month' } = {}) {
  const t0 = performance.now();
  const since = opts.since ?? '0000', until = opts.until ? (opts.until.length === 10 ? opts.until + 'T99' : opts.until) : '9999';
  const want = new Set<EventKind>(opts.kinds?.length ? opts.kinds : ['created', 'updated', 'superseded', 'decision', 'milestone', 'link', 'handoff']);
  const pw = opts.project ? 'AND project = ?' : '';
  const pa = opts.project ? [opts.project] : [];
  const ev: TimelineEvent[] = [];
  const rows = db.prepare(`SELECT id, title, type, project, created, updated, status, superseded_by FROM neurons
    WHERE ((created BETWEEN ? AND ?) OR (updated BETWEEN ? AND ?)) ${pw}`).all(since, until, since, until, ...pa) as any[];
  for (const r of rows) {
    const inRange = (t: string) => t && t >= since && t <= until;
    if (inRange(r.created)) {
      const k: EventKind = r.type === 'decision' ? 'decision' : r.type === 'milestone' ? 'milestone' : 'created';
      if (want.has(k)) ev.push({ at: r.created, kind: k, ref: r.id, label: r.title, type: r.type, project: r.project });
      else if (want.has('created')) ev.push({ at: r.created, kind: 'created', ref: r.id, label: r.title, type: r.type, project: r.project });
    }
    if (r.updated !== r.created && inRange(r.updated)) {
      if (r.status === 'superseded' && want.has('superseded')) ev.push({ at: r.updated, kind: 'superseded', ref: r.id, label: r.title, type: r.type, project: r.project, detail: r.superseded_by ? `superseded by ${r.superseded_by}` : undefined });
      else if (want.has('updated')) ev.push({ at: r.updated, kind: 'updated', ref: r.id, label: r.title, type: r.type, project: r.project });
    }
  }
  if (want.has('link')) {
    const links = db.prepare(`SELECT e.src, e.rel, e.dst_ref, e.created, n.title, n.project, t.title AS dst_title FROM edges e JOIN neurons n ON n.id = e.src LEFT JOIN neurons t ON t.id = e.dst_ref
      WHERE e.created BETWEEN ? AND ? ${opts.project ? 'AND n.project = ?' : ''}`).all(since, until, ...pa) as any[];
    for (const l of links) ev.push({ at: l.created, kind: 'link', ref: l.src, label: l.title, project: l.project, detail: `${l.rel} → ${l.dst_title ?? l.dst_ref ?? '(unresolved)'}` });
  }
  if (want.has('handoff')) {
    const hs = db.prepare(`SELECT path, title, project, frontmatter FROM docs WHERE kind = 'handoff' AND ord = 0 ${pw}`).all(...pa) as any[];
    for (const h of hs) {
      const fm = h.frontmatter ? JSON.parse(h.frontmatter) : {};
      if (fm.date && fm.date >= since && fm.date <= until) ev.push({ at: fm.date, kind: 'handoff', ref: `doc:${h.path}`, label: h.title, project: h.project, detail: fm.agent ? `by ${fm.agent}` : undefined });
    }
  }
  ev.sort((a, b) => b.at.localeCompare(a.at));
  const bucket = opts.bucket ?? 'week';
  const key = (at: string) => {
    if (bucket === 'day') return at.slice(0, 10);
    if (bucket === 'month') return at.slice(0, 7);
    const d = new Date(at.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10);
  };
  const buckets = new Map<string, Record<string, number>>();
  for (const e of ev) { const k = key(e.at); const b = buckets.get(k) ?? {}; b[e.kind] = (b[e.kind] ?? 0) + 1; buckets.set(k, b); }
  const limit = Math.min(opts.limit ?? 300, 2000);
  return { events: ev.slice(0, limit), total: ev.length, buckets: [...buckets].sort((a, b) => a[0].localeCompare(b[0])).map(([at, counts]) => ({ at, counts })), bucket, ms: Math.round(performance.now() - t0) };
}
