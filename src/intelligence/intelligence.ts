import { createHash } from 'node:crypto';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { resume, interruptedSessions } from '../projects/resume.ts';
import type { Brain } from '../brain.ts';

/**
 * Personal intelligence (docs/PERSONAL_INTELLIGENCE.md): today's next actions, goal momentum, insights and weekly
 * reviews. Every statement is computed from records in the vault and carries its evidence (refs or paths); nothing is
 * generated text. Weekly reviews are written to reviews/<year>-W<week>.md and never overwrite a review you edited.
 */
export interface Evidence { ref: string; title?: string }
export interface NextAction { project: string; action: string; reason: string; evidence: string[]; priority: number }
export interface GoalState { id: string; title: string; project: string | null; state: 'moving' | 'quiet' | 'stalled'; last_activity: string | null; activity_30d: number; evidence: Evidence[] }
export interface Insight { kind: string; severity: 'info' | 'warn'; message: string; evidence: Evidence[]; suggestion: string }

const DAY = 864e5;
const iso = (t: number) => new Date(t).toISOString();

/** Goals with recent supporting activity: linked memories (supports/achieves/pursues/part_of/related_to), same-project changes. */
export function goalStates(brain: Brain, now = Date.now()): GoalState[] {
  const goals = brain.db.prepare(`SELECT id, title, project, updated FROM neurons WHERE type = 'goal' AND status = 'active' ORDER BY importance DESC, updated DESC`).all() as any[];
  return goals.map((g) => {
    const linked = brain.db.prepare(`SELECT n.id, n.title, n.updated FROM edges e JOIN neurons n ON n.id = CASE WHEN e.src = ? THEN e.dst_ref ELSE e.src END
      WHERE (e.src = ? OR e.dst_ref = ?) AND n.status = 'active' ORDER BY n.updated DESC LIMIT 50`).all(g.id, g.id, g.id) as any[];
    const proj = g.project ? brain.db.prepare(`SELECT id, title, updated FROM neurons WHERE project = ? AND id != ? AND status = 'active' ORDER BY updated DESC LIMIT 50`).all(g.project, g.id) as any[] : [];
    const acts = [...new Map([...linked, ...proj].map((x) => [x.id, x])).values()].sort((a, b) => b.updated.localeCompare(a.updated));
    const recent = acts.filter((x) => now - Date.parse(x.updated) <= 30 * DAY);
    const last = acts[0]?.updated ?? null;
    const age = last ? (now - Date.parse(last)) / DAY : Infinity;
    return { id: g.id, title: g.title, project: g.project, state: age <= 14 ? 'moving' : age <= 45 ? 'quiet' : 'stalled', last_activity: last, activity_30d: recent.length,
      evidence: acts.slice(0, 3).map((x) => ({ ref: x.id, title: x.title })) } as GoalState;
  });
}

export function insights(brain: Brain, now = Date.now()): Insight[] {
  const out: Insight[] = [];
  for (const g of goalStates(brain, now).filter((x) => x.state === 'stalled'))
    out.push({ kind: 'stalled_goal', severity: 'warn', message: `Goal "${g.title}" has had no related activity ${g.last_activity ? `since ${g.last_activity.slice(0, 10)}` : 'yet'}`, evidence: [{ ref: g.id, title: g.title }, ...g.evidence], suggestion: 'Decide the next step, link work to it, or archive the goal' });
  // Recurring problems: ≥3 problems sharing a tag/topic or the same project within 90 days.
  const probs = brain.db.prepare(`SELECT id, title, project, tags, topics, updated FROM neurons WHERE type = 'problem' AND status = 'active'`).all() as any[];
  const groups = new Map<string, any[]>();
  for (const p of probs.filter((x) => now - Date.parse(x.updated) <= 90 * DAY)) {
    const keys = [...(JSON.parse(p.tags ?? '[]') as string[]).map((t) => `tag:${t.toLowerCase()}`), ...(JSON.parse(p.topics ?? '[]') as string[]).map((t) => `topic:${t.toLowerCase()}`), ...(p.project ? [`project:${p.project}`] : [])];
    for (const k of keys) groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  for (const [k, ps] of groups) if (ps.length >= 3)
    out.push({ kind: 'recurring_problem', severity: 'warn', message: `${ps.length} problems recorded about ${k.replace(':', ' ')} in the last 90 days`, evidence: ps.slice(0, 5).map((p) => ({ ref: p.id, title: p.title })), suggestion: 'Look for a shared root cause; record it as a lesson or decision' });
  // Problems without a recorded solution after 14 days.
  for (const p of probs.filter((x) => now - Date.parse(x.updated) > 14 * DAY)) {
    const solved = brain.db.prepare(`SELECT 1 FROM edges WHERE rel IN ('solves', 'caused_by') AND (dst_ref = ? OR src = ?) LIMIT 1`).get(p.id, p.id);
    if (!solved) out.push({ kind: 'open_problem', severity: 'info', message: `Problem "${p.title}" has no linked solution (recorded ${String(p.updated).slice(0, 10)})`, evidence: [{ ref: p.id, title: p.title }], suggestion: 'Link the fix with a "solves" relationship, or mark it resolved' });
  }
  // Decisions recorded without any rationale.
  for (const d of brain.db.prepare(`SELECT id, title FROM neurons WHERE type = 'decision' AND status = 'active' AND length(trim(content)) < 15 LIMIT 10`).all() as any[])
    out.push({ kind: 'decision_without_rationale', severity: 'info', message: `Decision "${d.title}" has no recorded reasoning`, evidence: [{ ref: d.id, title: d.title }], suggestion: 'Add why it was decided and what was rejected' });
  // Review backlog.
  const pending = brain.inbox.list();
  const old = pending.filter((p) => now - Date.parse(p.created) > 7 * DAY);
  if (old.length) out.push({ kind: 'review_backlog', severity: old.length > 10 ? 'warn' : 'info', message: `${old.length} proposal(s) waiting more than a week for review`, evidence: old.slice(0, 5).map((p) => ({ ref: p.path, title: p.title })), suggestion: 'Approve or reject them in the Memory Inbox' });
  // Lessons learned but not connected to anything (easy to forget).
  const orphanLessons = brain.db.prepare(`SELECT id, title FROM neurons n WHERE type = 'lesson' AND status = 'active' AND NOT EXISTS (SELECT 1 FROM edges e WHERE e.src = n.id OR e.dst_ref = n.id) LIMIT 5`).all() as any[];
  if (orphanLessons.length >= 2) out.push({ kind: 'unconnected_lessons', severity: 'info', message: `${orphanLessons.length} lessons are not linked to the work they came from`, evidence: orphanLessons.map((l) => ({ ref: l.id, title: l.title })), suggestion: 'Run "Suggest links & fixes" in the Memory Inbox' });
  return out;
}

/** Next actions across active projects, from each project's resume (handoff actions, blockers, open tasks). */
export async function nextActions(brain: Brain, limit = 10): Promise<NextAction[]> {
  const out: NextAction[] = [];
  for (const p of brain.projects.list().filter((x) => (x.status ?? 'active') === 'active')) {
    try {
      const r = await resume(brain, p.slug, { context: false });
      for (const rec of r.recommendations.slice(0, 3)) out.push({ project: p.slug, action: rec.action, reason: rec.reason, evidence: rec.evidence, priority: rec.priority + (p.priority ?? 0) * 5 });
    } catch { /* a broken project should not hide the others */ }
  }
  return out.sort((a, b) => b.priority - a.priority).slice(0, limit);
}

export async function today(brain: Brain, now = Date.now()) {
  const goals = goalStates(brain, now);
  const recent = brain.db.prepare(`SELECT id, type, title, project, updated FROM neurons WHERE status = 'active' AND updated >= ? ORDER BY updated DESC LIMIT 15`).all(iso(now - 2 * DAY)) as any[];
  return {
    date: iso(now).slice(0, 10),
    next_actions: await nextActions(brain, 8),
    goals: { moving: goals.filter((g) => g.state === 'moving'), quiet: goals.filter((g) => g.state === 'quiet'), stalled: goals.filter((g) => g.state === 'stalled') },
    inbox: { pending: brain.inbox.list().length },
    interrupted_sessions: interruptedSessions(brain).map((s) => ({ id: s.id, objective: s.objective, project: s.project, updated: s.updated, path: s.path })),
    insights: insights(brain, now),
    recent,
  };
}

// ---------------------------------------------------------------- weekly review
export function isoWeek(d: Date): { year: number; week: number; start: Date; end: Date } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / DAY + 1) / 7);
  const start = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() - (dow - 1)));
  const end = new Date(start.getTime() + 7 * DAY - 1);
  return { year, week, start, end };
}

const bodyHash = (s: string) => createHash('sha256').update(s.trim()).digest('hex').slice(0, 16);

export async function weeklyReview(brain: Brain, opts: { date?: Date; write?: boolean } = {}) {
  const w = isoWeek(opts.date ?? new Date());
  const from = w.start.toISOString(), to = w.end.toISOString();
  const path = `reviews/${w.year}-W${String(w.week).padStart(2, '0')}.md`;
  const created = brain.db.prepare(`SELECT id, type, title, project, created FROM neurons WHERE status IN ('active','superseded') AND created >= ? AND created <= ? ORDER BY created`).all(from, to) as any[];
  const byType = (t: string) => created.filter((n) => n.type === t);
  const completed: { project: string; text: string; date: string }[] = [];
  for (const p of brain.projects.list()) {
    if (!brain.vault.exists(`projects/${p.slug}/HISTORY.md`)) continue;
    for (const l of brain.vault.read(`projects/${p.slug}/HISTORY.md`).split('\n')) {
      const m = /^- (\d{4}-\d{2}-\d{2})(?: \d{2}:\d{2})?: task completed: (.+?)(?: \(([^)]*)\))?$/.exec(l);
      if (m && m[1] >= from.slice(0, 10) && m[1] <= to.slice(0, 10)) completed.push({ project: p.slug, text: m[2], date: m[1] });
    }
  }
  const handoffs = brain.db.prepare(`SELECT path, title, project, updated FROM docs WHERE kind = 'handoff' AND ord = 0 AND updated >= ? AND updated <= ? ORDER BY updated`).all(from, to) as any[];
  const goals = goalStates(brain, w.end.getTime());
  const ins = insights(brain, w.end.getTime());
  const next = await nextActions(brain, 6);
  const L = (n: { id: string; title: string; project?: string }) => `- [[${n.title}]]${n.project ? ` _(${n.project})_` : ''} \`${n.id}\``;
  const sec = (title: string, items: string[], empty: string) => `## ${title}\n\n${items.length ? items.join('\n') : `- _${empty}_`}\n`;
  const body = [
    `# Weekly review ${w.year}-W${String(w.week).padStart(2, '0')}`,
    `${w.start.toISOString().slice(0, 10)} → ${w.end.toISOString().slice(0, 10)} · generated from the vault; every line links to its source.\n`,
    sec('Decisions', byType('decision').map(L), 'none recorded'),
    sec('Lessons', byType('lesson').map(L), 'none recorded'),
    sec('Completed tasks', completed.map((c) => `- ${c.text} _(${c.project}, ${c.date})_`), 'none recorded in project histories'),
    sec('Sessions handed off', handoffs.map((h) => `- ${h.title} _(${h.project ?? ''})_ \`${h.path}\``), 'none'),
    sec('Problems and solutions', [...byType('problem'), ...byType('solution')].map(L), 'none recorded'),
    sec('Goals', goals.map((g) => `- ${g.state === 'moving' ? '▲' : g.state === 'quiet' ? '■' : '▼'} [[${g.title}]] — ${g.state}${g.last_activity ? `, last activity ${g.last_activity.slice(0, 10)}` : ''} (${g.activity_30d} related in 30 days)`), 'no active goals'),
    sec('Worth attention', ins.map((i) => `- ${i.message} — ${i.suggestion}`), 'nothing flagged'),
    sec('Suggested focus for next week', next.map((n) => `- **${n.project}**: ${n.action} _(${n.reason})_`), 'no open next actions'),
    `## Notes\n\n- \n`,
  ].join('\n');
  const stats = { memories: created.length, decisions: byType('decision').length, lessons: byType('lesson').length, completed_tasks: completed.length, handoffs: handoffs.length, insights: ins.length };
  if (opts.write === false) return { path, written: false, body, stats };
  if (brain.vault.exists(path)) {
    const cur = parseFrontmatter<any>(brain.vault.read(path));
    if (cur.data.generated_hash && cur.data.generated_hash !== bodyHash(cur.body)) return { path, written: false, edited: true, body, stats, note: 'You edited this review; it was left unchanged.' };
  }
  brain.vault.write(path, serializeFrontmatter({ kind: 'review', week: `${w.year}-W${w.week}`, from: from.slice(0, 10), to: to.slice(0, 10), generated: new Date().toISOString(), generated_hash: bodyHash(body), stats }, body));
  brain.indexer.indexPath(path);
  return { path, written: true, body, stats };
}
