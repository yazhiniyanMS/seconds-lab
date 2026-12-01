import { parseFrontmatter } from '../core/frontmatter.ts';
import { err } from '../core/errors.ts';
import { shingles, jaccard } from '../core/text.ts';
import { git, gitState } from './git.ts';
import { manualFreshness } from './manuals.ts';
import type { Brain } from '../brain.ts';
import type { Privacy } from '../security/permissions.ts';

/**
 * Resume engine (docs/SESSIONS.md). Turns "resume X" into: the project, its latest handoff, what changed since,
 * what is stale, what to do next (with evidence), and a budgeted context package. Every finding and recommendation
 * is derived from a record (handoff, session, task list, git, manual freshness) and cites it.
 */
export interface Finding { kind: string; severity: 'info' | 'warn'; message: string; evidence: string[] }
export interface Recommendation { action: string; reason: string; evidence: string[]; priority: number }

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function lev(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Resolve a project from free text (slug, name, tag, or a close misspelling). Ambiguity is reported, never guessed. */
export function resolveProject(brain: Brain, text: string): { slug: string; via: string } {
  const ps = brain.projects.list();
  if (!ps.length) throw err('NO_PROJECTS', 'There are no projects in this vault');
  const q = norm(text.replace(/^(resume|continue( development)?( on)?|work on)\s+/i, ''));
  const words = new Set(q.split(' '));
  const exact = ps.find((p) => p.slug === q || norm(p.slug) === q || norm(p.name) === q);
  if (exact) return { slug: exact.slug, via: 'exact' };
  const scored = ps.map((p) => {
    const names = [norm(p.slug), norm(p.name), ...(p.tags ?? []).map(norm)];
    let s = 0, via = '';
    for (const n of names) {
      if (n && (words.has(n) || q.includes(n))) { s = Math.max(s, 3); via = 'mentioned'; }
      // Fuzzy: every word of the name appears in the query, exactly or with a small typo (≤1 edit, ≤2 for ≥5 letters).
      const toks = n.split(' ').filter(Boolean);
      const near = (t: string) => words.has(t) || [...words].some((w) => w.length >= 4 && t.length >= 4 && lev(w, t) <= (t.length >= 5 ? 2 : 1));
      if (toks.length && toks.every(near) && s < 2) { s = 2; via = 'fuzzy'; }
    }
    return { p, s, via };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  if (!scored.length) throw err('NOT_FOUND', `No project matches "${text}". Projects: ${ps.map((p) => p.slug).join(', ')}`);
  if (scored.length > 1 && scored[0].s === scored[1].s) throw err('AMBIGUOUS', `"${text}" matches several projects: ${scored.filter((x) => x.s === scored[0].s).map((x) => x.p.slug).join(', ')}`);
  return { slug: scored[0].p.slug, via: scored[0].via };
}

/** Split a Markdown handoff body into its sections' bullet items. */
export function handoffSections(body: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let cur = '';
  for (const line of body.split('\n')) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) { cur = h[1].trim().toLowerCase(); out[cur] = []; continue; }
    const li = /^\s*-\s+(.+)$/.exec(line);
    if (cur && li && !/^_none recorded_$/.test(li[1].trim())) out[cur].push(li[1].trim());
  }
  return out;
}

export interface ResumeOptions { task?: string; preset?: string; budget?: number; privacy?: Privacy[]; interruptedAfterHours?: number; context?: boolean }

export async function resume(brain: Brain, projectText: string, opts: ResumeOptions = {}) {
  const { slug, via } = resolveProject(brain, projectText);
  const st = brain.projects.status(slug, { git: true });
  const meta = st.meta;
  const now = Date.now();
  const findings: Finding[] = [];
  const recs: Recommendation[] = [];
  const hours = opts.interruptedAfterHours ?? 6;

  // Sessions: active / interrupted.
  const sessions = brain.sessions.list({ project: slug, limit: 50 });
  const active = sessions.filter((s) => s.status === 'active');
  const interrupted = active.filter((s) => now - Date.parse(s.updated) > hours * 3600_000);
  for (const s of interrupted) {
    findings.push({ kind: 'interrupted_session', severity: 'warn', message: `Session "${s.objective}" by ${s.agent} has been inactive since ${s.updated.slice(0, 16)} without a handoff`, evidence: [s.path] });
    recs.push({ action: `Recover interrupted session ${s.id} (session_recover) before starting new work`, reason: 'Its recorded progress is not in any handoff yet', evidence: [s.path], priority: 100 });
  }
  for (const s of active.filter((x) => !interrupted.includes(x)))
    findings.push({ kind: 'active_session', severity: 'info', message: `Session "${s.objective}" by ${s.agent} is still active (last update ${s.updated.slice(0, 16)})`, evidence: [s.path] });

  // Latest handoff.
  const latest = st.handoffs[0];
  const parsed = latest ? parseFrontmatter<any>(brain.vault.read(latest.path)) : undefined;
  const sections = parsed ? handoffSections(parsed.body) : {};
  if (!latest) findings.push({ kind: 'no_handoff', severity: 'warn', message: 'No session handoff has been recorded for this project', evidence: [] });
  else {
    const ageDays = (now - Date.parse(parsed!.data.date)) / 864e5;
    if (ageDays > 14) findings.push({ kind: 'handoff_old', severity: 'warn', message: `The latest handoff is ${Math.floor(ageDays)} days old`, evidence: [latest.path] });
  }

  // Git: what changed since the handoff.
  let commitsSince: { sha: string; date: string; subject: string }[] = [], changedFiles: string[] = [];
  const gs = st.git && !('error' in st.git) ? st.git : null;
  if (gs && meta.repo_path) {
    const from = parsed?.data.git_head;
    if (from && from !== gs.head) {
      try {
        commitsSince = git(meta.repo_path, ['log', '--date=short', '--pretty=format:%h\x1f%ad\x1f%s', `${from}..HEAD`]).split('\n').filter(Boolean).map((l) => { const [sha, date, subject] = l.split('\x1f'); return { sha, date, subject }; });
        changedFiles = git(meta.repo_path, ['diff', '--name-only', `${from}..HEAD`]).split('\n').filter(Boolean);
      } catch { findings.push({ kind: 'git_history_changed', severity: 'warn', message: `The handoff's commit ${from} is no longer in the history (rebased or different clone)`, evidence: [latest!.path] }); }
      if (commitsSince.length) {
        findings.push({ kind: 'commits_since_handoff', severity: 'warn', message: `${commitsSince.length} commit(s) since the last handoff touching ${changedFiles.length} file(s)`, evidence: commitsSince.slice(0, 10).map((c) => `git:${c.sha}`) });
        recs.push({ action: `Review the ${commitsSince.length} commit(s) made since the last handoff before continuing`, reason: `Work happened after the handoff (latest: ${commitsSince[0].sha} ${commitsSince[0].subject})`, evidence: commitsSince.slice(0, 5).map((c) => `git:${c.sha}`), priority: 90 });
      }
    }
    if (gs.dirty.length) findings.push({ kind: 'uncommitted_changes', severity: 'warn', message: `${gs.dirty.length} uncommitted change(s) in the working tree`, evidence: gs.dirty.slice(0, 15) });
  }

  // Status freshness.
  const statusRow = brain.db.prepare(`SELECT updated FROM docs WHERE path = ? AND ord = 0`).get(`projects/${slug}/STATUS.md`) as any;
  const lastActivity = Math.max(latest ? Date.parse(parsed!.data.date) : 0, commitsSince[0] ? Date.parse(commitsSince[0].date) : 0);
  if (statusRow && lastActivity && Date.parse(statusRow.updated) < lastActivity - 60_000)
    findings.push({ kind: 'status_outdated', severity: 'info', message: `STATUS.md (updated ${String(statusRow.updated).slice(0, 10)}) is older than the latest activity`, evidence: [`projects/${slug}/STATUS.md`] });

  // Manuals.
  const stale = manualFreshness(brain).filter((m) => m.project === slug && m.status === 'stale');
  if (stale.length) {
    findings.push({ kind: 'stale_manuals', severity: 'info', message: `${stale.length} manual(s) are stale: ${stale.map((m) => m.path.split('/').pop()).join(', ')}`, evidence: stale.map((m) => m.path) });
    recs.push({ action: `Regenerate ${stale.length} stale manual(s) (brain project reindex ${slug})`, reason: 'Cited sources changed since they were verified', evidence: stale.map((m) => m.path), priority: 20 });
  }

  // Recommendations from the handoff and task list (in recorded order).
  const ev = latest ? [latest.path] : [];
  for (const b of [...(sections['blockers'] ?? [])]) recs.push({ action: `Resolve blocker: ${b}`, reason: 'Recorded as a blocker in the latest handoff', evidence: ev, priority: 80 });
  (sections['next recommended actions'] ?? []).forEach((a, i) => recs.push({ action: a, reason: 'Next action recorded in the latest handoff', evidence: ev, priority: 70 - i }));
  for (const u of sections['unfinished tasks'] ?? []) recs.push({ action: `Finish: ${u}`, reason: 'Unfinished in the latest handoff', evidence: ev, priority: 50 });
  for (const t of st.open_tasks) recs.push({ action: t.text, reason: 'Open task in TASKS.md', evidence: [`projects/${slug}/TASKS.md:${t.line}`], priority: 40 });
  // De-duplicate near-identical recommendations (keep the highest priority).
  recs.sort((a, b) => b.priority - a.priority);
  const kept: Recommendation[] = [];
  for (const r of recs) { const sh = shingles(r.action.replace(/^(Resolve blocker|Finish): /, '')); if (!kept.some((k) => jaccard(shingles(k.action.replace(/^(Resolve blocker|Finish): /, '')), sh) > 0.6)) kept.push(r); }
  if (!kept.length) kept.push({ action: 'Define the next objective (no handoff, tasks or blockers are recorded)', reason: 'Nothing to continue from', evidence: [], priority: 0 });

  // Context package for the task (defaults to the handoff objective).
  const task = opts.task ?? parsed?.data.objective ?? `continue work on ${meta.name}`;
  const pkg = opts.context === false ? null : await brain.context.build({ task, project: slug, preset: opts.preset ?? 'engineering', budget: opts.budget, privacy: opts.privacy });

  return {
    project: meta, resolved: { slug, via },
    status: st.status, open_tasks: st.open_tasks, decisions: st.decisions, git: st.git,
    latest_handoff: latest ? { path: latest.path, ...parsed!.data, sections, body: parsed!.body } : null,
    earlier_handoffs: st.handoffs.slice(1),
    sessions: { active: active.map((s) => ({ ...s, interrupted: interrupted.includes(s) })), recent: sessions.filter((s) => s.status !== 'active').slice(0, 5) },
    changes_since_handoff: { commits: commitsSince.slice(0, 50), files: changedFiles.slice(0, 200) },
    findings, recommendations: kept.slice(0, 12), next: kept[0],
    context: pkg ? { task, preset: pkg.preset, budget: pkg.budget, used: pkg.used, items: pkg.items.map((i) => ({ tier: i.tier, ref: i.ref, title: i.title, why: i.why })), text: pkg.text } : null,
  };
}

/** Sessions left active and idle longer than `hours` (any project). */
export function interruptedSessions(brain: Brain, hours = 6) {
  const now = Date.now();
  return brain.sessions.list({ status: 'active', limit: 500 }).filter((s) => now - Date.parse(s.updated) > hours * 3600_000);
}
