import { readdirSync, existsSync } from 'node:fs';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { newId, nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { gitState } from './git.ts';
import { createHandoff } from './handoff.ts';
import type { Brain } from '../brain.ts';

/**
 * AI-independent work sessions (docs/SESSIONS.md). A session is a Markdown record in projects/<p>/sessions/ that agents
 * update incrementally while they work; the handoff is generated from the recorded entries, not from memory.
 */
export const ENTRY_TYPES = ['progress', 'completed', 'decision', 'discovery', 'blocker', 'failed_attempt', 'question', 'assumption', 'file', 'command', 'test', 'next', 'note'] as const;
export type EntryType = typeof ENTRY_TYPES[number];
export interface SessionEntry { at: string; type: EntryType; text: string; by?: string }
export interface SessionMeta {
  kind: 'session'; id: string; project: string; objective: string; status: 'active' | 'ended' | 'abandoned' | 'interrupted'; agent: string; provider?: string; model?: string;
  started: string; updated: string; ended?: string; git_start?: string; git_end?: string; handoff?: string; state?: string; entries: SessionEntry[];
}

const SECTION: Record<EntryType, string> = { progress: 'Progress log', completed: 'Completed', decision: 'Decisions', discovery: 'Discoveries', blocker: 'Blockers',
  failed_attempt: 'Failed attempts', question: 'Open questions', assumption: 'Unverified assumptions', file: 'Files touched', command: 'Commands', test: 'Tests', next: 'Next actions', note: 'Notes' };

function render(s: SessionMeta): string {
  const groups = ENTRY_TYPES.map((t) => [t, s.entries.filter((e) => e.type === t)] as const).filter(([, es]) => es.length);
  return `# Session: ${s.objective.split('\n')[0].slice(0, 120)}\n\n**Status:** ${s.status} · **Agent:** ${s.agent}${s.model ? ` (${s.model})` : ''} · **Started:** ${s.started.slice(0, 16).replace('T', ' ')}\n\n` +
    (s.state ? `## Current state\n${s.state}\n\n` : '') +
    groups.map(([t, es]) => `## ${SECTION[t]}\n${es.map((e) => `- ${e.at.slice(0, 16).replace('T', ' ')} — ${e.text.replace(/\n/g, ' ')}${e.by && e.by !== s.agent ? ` _(${e.by})_` : ''}`).join('\n')}\n`).join('\n');
}

export class Sessions {
  brain: Brain;
  constructor(brain: Brain) { this.brain = brain; }

  private path(project: string, id: string) {
    const dir = this.brain.vault.path(`projects/${project}/sessions`);
    if (existsSync(dir)) for (const f of readdirSync(dir)) if (f.endsWith(`-${id}.md`)) return `projects/${project}/sessions/${f}`;
    return null;
  }

  /** Find a session by id across projects (ids are unique). */
  locate(id: string): { project: string; path: string } {
    if (!/^s_[a-z0-9]+$/.test(id)) throw err('VALIDATION', 'bad session id');
    const row = this.brain.db.prepare(`SELECT path, project FROM docs WHERE kind = 'session' AND ord = 0 AND path LIKE ? ESCAPE '\\'`).get(`%-${id}.md`) as any;
    if (row) return { project: row.project, path: row.path };
    for (const p of this.brain.projects.list()) { const path = this.path(p.slug, id); if (path) return { project: p.slug, path }; }
    throw err('NOT_FOUND', `No session ${id}`);
  }

  start(project: string, input: { objective: string; agent: string; provider?: string; model?: string; state?: string }): SessionMeta {
    const meta = this.brain.projects.meta(project);
    if (!input.objective?.trim()) throw err('VALIDATION', 'objective is required');
    const gs = meta.repo_path ? gitState(meta.repo_path, 1) : undefined;
    const now = nowIso();
    const s: SessionMeta = { kind: 'session', id: newId('s'), project, objective: input.objective.trim().slice(0, 2000), status: 'active', agent: input.agent, provider: input.provider, model: input.model,
      started: now, updated: now, git_start: gs && !('error' in gs) ? gs.head : undefined, state: input.state, entries: [] };
    this.write(s, `projects/${project}/sessions/${now.replace(/[:.]/g, '-').slice(0, 19)}-${s.id}.md`);
    this.brain.projects.appendHistory(project, `session started by ${input.agent}: ${s.objective.split('\n')[0].slice(0, 100)}`);
    return s;
  }

  get(id: string): SessionMeta & { path: string } {
    const { path } = this.locate(id);
    const { data } = parseFrontmatter<SessionMeta>(this.brain.vault.read(path));
    return { ...data, entries: data.entries ?? [], path };
  }

  list(filter: { project?: string; status?: string; limit?: number } = {}) {
    const rows = this.brain.db.prepare(`SELECT path, project, frontmatter FROM docs WHERE kind = 'session' AND ord = 0 ${filter.project ? 'AND project = ?' : ''} ORDER BY path DESC LIMIT ?`)
      .all(...(filter.project ? [filter.project] : []), Math.min(filter.limit ?? 50, 500)) as any[];
    return rows.map((r) => { const f = JSON.parse(r.frontmatter ?? '{}'); return { id: f.id, project: r.project, objective: f.objective, status: f.status, agent: f.agent, model: f.model, started: f.started, updated: f.updated, entries: (f.entries ?? []).length, handoff: f.handoff, path: r.path }; })
      .filter((s) => !filter.status || s.status === filter.status);
  }

  /** Append entries and/or update the current state. Only active sessions accept updates. */
  update(id: string, upd: { entries?: { type: EntryType; text: string }[]; state?: string }, by: string): SessionMeta {
    const s = this.get(id);
    if (s.status !== 'active') throw err('CONFLICT', `Session ${id} is ${s.status}`);
    const now = nowIso();
    for (const e of upd.entries ?? []) {
      if (!ENTRY_TYPES.includes(e.type)) throw err('VALIDATION', `entry type must be one of ${ENTRY_TYPES.join(', ')}`);
      if (!e.text?.trim()) throw err('VALIDATION', 'entry text required');
      s.entries.push({ at: now, type: e.type, text: e.text.trim().slice(0, 4000), by });
    }
    if (s.entries.length > 2000) throw err('VALIDATION', 'session has too many entries; end it and start a new one');
    if (upd.state !== undefined) s.state = upd.state.slice(0, 8000);
    s.updated = now;
    const { path, ...rest } = s;
    this.write(rest as SessionMeta, path);
    return rest as SessionMeta;
  }

  /**
   * Close a session that stopped without a handoff (crash, usage limit, closed window). The handoff is built only from
   * recorded entries and is marked interrupted, so the next agent knows completion was not confirmed.
   */
  recover(id: string, by: string) {
    return this.handoff(id, { status: 'interrupted', summary: `Recovered by ${by}: the session stopped without a handoff; only recorded entries are included and completion is unconfirmed.` }, by);
  }

  /** End the session and generate a handoff from its recorded entries (plus git state). */
  handoff(id: string, extra: { summary?: string; next_actions?: string[]; status?: 'ended' | 'abandoned' | 'interrupted' } = {}, by: string) {
    const s = this.get(id);
    if (s.status !== 'active') throw err('CONFLICT', `Session ${id} is already ${s.status}`);
    const pick = (t: EntryType) => s.entries.filter((e) => e.type === t).map((e) => e.text);
    const tests = pick('test');
    const h = createHandoff(this.brain, { project: s.project, agent: s.agent, provider: s.provider, model: s.model, session_id: s.id, interrupted: extra.status === 'interrupted', summary: extra.summary,
      objective: s.objective, initial_state: s.state, completed: [...pick('completed'), ...pick('progress')], files_modified: pick('file'), commands: pick('command'),
      tests, test_results: tests.length ? tests[tests.length - 1] : undefined, decisions: pick('decision'), discoveries: pick('discovery'), problems: [],
      blockers: pick('blocker'), failed_attempts: pick('failed_attempt'), questions: pick('question'), assumptions: pick('assumption'),
      unfinished: pick('blocker').length ? pick('blocker') : undefined, next_actions: [...pick('next'), ...(extra.next_actions ?? [])] });
    const meta = this.brain.projects.meta(s.project);
    const gs = meta.repo_path ? gitState(meta.repo_path, 1) : undefined;
    const { path, ...rest } = s;
    const ended: SessionMeta = { ...(rest as SessionMeta), status: extra.status ?? 'ended', ended: nowIso(), updated: nowIso(), handoff: h.path, git_end: gs && !('error' in gs) ? gs.head : undefined };
    if (extra.summary) ended.entries.push({ at: nowIso(), type: 'note', text: `Summary: ${extra.summary}`, by });
    this.write(ended, path);
    return { session: ended, handoff: h.path };
  }

  private write(s: SessionMeta, path: string) {
    this.brain.vault.write(path, serializeFrontmatter(s as any, render(s)));
    this.brain.indexer.indexPath(path);
  }
}
