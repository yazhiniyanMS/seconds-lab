import { shingles, jaccard, candidatePairs } from '../core/text.ts';
import { manualFreshness } from '../projects/manuals.ts';
import { findConflicts } from '../sync/sync.ts';
import type { Brain } from '../brain.ts';

export type Severity = 'info' | 'warn' | 'error';
export interface Finding { check: string; severity: Severity; message: string; refs: string[]; suggestion: string }

/**
 * Memory health report. Read-only: produces findings and suggestions; never deletes or rewrites.
 */
export function healthReport(brain: Brain): { findings: Finding[]; summary: Record<string, number>; generated: string } {
  const db = brain.db;
  const s = brain.vault.settings().health;
  const now = Date.now();
  const f: Finding[] = [];
  const all = db.prepare(`SELECT id, type, title, content, entity, status, updated, valid_to, expires, provenance, project, superseded_by FROM neurons`).all() as any[];
  const active = all.filter((n) => n.status === 'active');

  // Duplicates
  const sh = active.map((n) => shingles(`${n.title}\n${n.content}`));
  const reported = new Set<string>();
  // Exact title+content duplicates are grouped by key; near-duplicates come from shared-shingle candidates.
  const exact = new Map<string, number>();
  const pairs: [number, number][] = [];
  active.forEach((n, i) => { const k = `${n.type}|${n.title.toLowerCase()}|${n.content}`; const p = exact.get(k); if (p !== undefined) pairs.push([p, i]); else exact.set(k, i); });
  pairs.push(...candidatePairs(sh, active.map((n) => n.type), 2, 50));
  for (const [i, j] of pairs) {
    if (active[i].type !== active[j].type) continue;
    const sim = active[i].title.toLowerCase() === active[j].title.toLowerCase() && active[i].content === active[j].content ? 1 : jaccard(sh[i], sh[j]);
    if (sim >= 0.6 && !reported.has(active[j].id)) {
      reported.add(active[j].id);
      f.push({ check: 'duplicate', severity: 'warn', message: `Possible duplicates (${Math.round(sim * 100)}%): "${active[i].title}" / "${active[j].title}"`, refs: [active[i].id, active[j].id], suggestion: 'Run `brain inbox consolidate` to propose a merge.' });
    }
  }
  // Explicit contradictions
  for (const e of db.prepare(`SELECT src, COALESCE(dst_ref, dst) dst FROM edges WHERE rel = 'contradicts'`).all() as any[]) {
    f.push({ check: 'contradiction', severity: 'warn', message: `${e.src} contradicts ${e.dst}`, refs: [e.src, e.dst], suggestion: 'Decide which is current and supersede the other.' });
  }
  // Implicit conflicts: same type+title, both active, different content
  const byKey = new Map<string, any[]>();
  for (const n of active) if (['fact', 'preference', 'decision', 'person', 'project'].includes(n.type)) { const k = `${n.type}|${n.title.toLowerCase()}`; byKey.set(k, [...(byKey.get(k) ?? []), n]); }
  for (const group of byKey.values()) if (group.length > 1 && new Set(group.map((g) => g.content.trim())).size > 1) {
    f.push({ check: 'conflict', severity: 'warn', message: `${group.length} active "${group[0].type}" memories titled "${group[0].title}" disagree`, refs: group.map((g) => g.id), suggestion: 'Keep one active; supersede the rest (history is preserved).' });
  }
  // Expired / stale
  for (const n of active) {
    if (n.expires && Date.parse(n.expires) < now) f.push({ check: 'expired', severity: 'info', message: `"${n.title}" expired ${n.expires.slice(0, 10)}`, refs: [n.id], suggestion: 'Archive or set status: expired.' });
    else if (n.valid_to && Date.parse(n.valid_to) < now) f.push({ check: 'out-of-validity', severity: 'info', message: `"${n.title}" valid only until ${n.valid_to.slice(0, 10)}`, refs: [n.id], suggestion: 'Mark expired or extend validity.' });
    else if (['fact', 'observation', 'task', 'goal'].includes(n.type) && n.updated && (now - Date.parse(n.updated)) / 864e5 > s.stale_days)
      f.push({ check: 'stale', severity: 'info', message: `"${n.title}" not updated in ${Math.floor((now - Date.parse(n.updated)) / 864e5)} days`, refs: [n.id], suggestion: 'Re-verify or archive.' });
  }
  // Provenance and unverified inferences
  for (const n of all) {
    const prov = n.provenance ? JSON.parse(n.provenance) : [];
    if (!prov.length) f.push({ check: 'no-provenance', severity: 'warn', message: `"${n.title}" has no provenance`, refs: [n.id], suggestion: 'Add a source or provenance entry.' });
    if (n.status === 'proposed') f.push({ check: 'unverified', severity: 'info', message: `"${n.title}" is still proposed`, refs: [n.id], suggestion: 'Confirm (status: active) or archive.' });
    if (n.superseded_by && !all.some((m) => m.id === n.superseded_by)) f.push({ check: 'broken-supersede', severity: 'error', message: `"${n.title}" superseded by missing ${n.superseded_by}`, refs: [n.id], suggestion: 'Fix superseded_by.' });
  }
  // Broken links
  for (const e of db.prepare(`SELECT src, rel, dst, path, origin FROM edges WHERE dst_ref IS NULL`).all() as any[]) {
    f.push({ check: 'broken-link', severity: e.origin === 'frontmatter' ? 'error' : 'warn', message: `${e.path}: ${e.rel} → "${e.dst.replace(/^path:/, '')}" does not resolve`, refs: [e.src], suggestion: 'Fix the link target or create the missing memory.' });
  }
  for (const e of db.prepare(`SELECT src, rel, dst_ref FROM edges WHERE status = 'proposed'`).all() as any[]) {
    f.push({ check: 'proposed-link', severity: 'info', message: `Unvalidated relationship ${e.src} ${e.rel} ${e.dst_ref}`, refs: [e.src], suggestion: 'Confirm or remove.' });
  }
  // Orphans
  const linked = new Set<string>();
  for (const e of db.prepare('SELECT src, dst_ref FROM edges').all() as any[]) { linked.add(e.src); if (e.dst_ref) linked.add(e.dst_ref); }
  for (const n of active) if (!linked.has(n.id) && !n.project && !n.entity && !['preference', 'identity'].includes(n.type))
    f.push({ check: 'orphan', severity: 'info', message: `"${n.title}" is not connected to anything`, refs: [n.id], suggestion: 'Link it to a project, person or concept.' });
  // Projects
  for (const p of brain.projects.list()) {
    const st = db.prepare(`SELECT MAX(indexed_at) m, COUNT(*) c FROM files WHERE project = ?`).get(p.slug) as any;
    const status = db.prepare(`SELECT updated FROM docs WHERE path = ? AND ord = 0`).get(`projects/${p.slug}/STATUS.md`) as any;
    if (!status) f.push({ check: 'project-docs', severity: 'warn', message: `${p.slug}: STATUS.md missing`, refs: [`doc:projects/${p.slug}/PROJECT.md`], suggestion: 'Run `brain project status-set`.' });
    else if (/Not yet recorded|^\s*(#[^\n]*\n|\s)*$/.test((db.prepare(`SELECT content FROM docs WHERE path = ? AND ord <= 1 ORDER BY ord DESC LIMIT 1`).get(`projects/${p.slug}/STATUS.md`) as any)?.content ?? ''))
      f.push({ check: 'project-docs', severity: 'info', message: `${p.slug}: status never recorded`, refs: [`doc:projects/${p.slug}/STATUS.md`], suggestion: 'Record current state.' });
    if (p.status === 'active' && status?.updated && (now - Date.parse(status.updated)) / 864e5 > s.project_idle_days)
      f.push({ check: 'project-idle', severity: 'info', message: `${p.slug} is active but status is ${Math.floor((now - Date.parse(status.updated)) / 864e5)} days old`, refs: [], suggestion: 'Update status or mark paused.' });
    if (p.repo_path && !db.prepare(`SELECT 1 FROM docs WHERE project = ? AND kind = 'manual' LIMIT 1`).get(p.slug))
      f.push({ check: 'missing-manual', severity: 'info', message: `${p.slug} has a repository but no manuals`, refs: [], suggestion: `Run \`brain manual generate ${p.slug}\`.` });
    void st;
  }
  // Manual freshness
  for (const m of manualFreshness(brain)) if (m.status === 'stale')
    f.push({ check: 'stale-manual', severity: 'warn', message: `${m.path}: ${m.changed.length} source(s) changed, ${m.missing.length} missing since ${m.last_verified?.slice(0, 10)}`, refs: [`doc:${m.path}`], suggestion: 'Regenerate (user edits will be proposed, not overwritten).' });
  // Parse errors, sync conflicts, old proposals
  for (const e of db.prepare('SELECT path, parse_error FROM files WHERE parse_error IS NOT NULL').all() as any[])
    f.push({ check: 'parse-error', severity: 'error', message: `${e.path}: invalid frontmatter (${e.parse_error.split('\n')[0]})`, refs: [], suggestion: 'Fix the YAML header.' });
  for (const c of findConflicts(brain))
    f.push({ check: 'sync-conflict', severity: 'error', message: c.kind === 'file' ? `${c.tool} conflict copy: ${c.conflict}` : `Neuron id ${c.id} appears in ${c.paths?.length} files`, refs: c.paths ?? [c.conflict], suggestion: 'Resolve with `brain sync resolve`.' });
  for (const p of brain.inbox.list()) if ((now - Date.parse(p.created)) / 864e5 > s.proposal_max_age_days)
    f.push({ check: 'old-proposal', severity: 'info', message: `Proposal "${p.title}" pending since ${p.created.slice(0, 10)}`, refs: [p.id], suggestion: 'Approve or reject.' });

  const summary: Record<string, number> = {};
  for (const x of f) summary[x.check] = (summary[x.check] ?? 0) + 1;
  return { findings: f, summary, generated: new Date().toISOString() };
}
