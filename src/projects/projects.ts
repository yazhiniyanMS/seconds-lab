import { existsSync, readdirSync } from 'node:fs';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { gitState } from './git.ts';
import type { Brain } from '../brain.ts';

export interface ProjectMeta {
  kind: 'project'; name: string; slug: string; description?: string; status: string; priority?: number; started?: string;
  goals?: string[]; people?: string[]; repo_path?: string; repo_url?: string; stack?: string[]; depends_on?: string[]; tags?: string[];
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FILES: Record<string, (m: ProjectMeta) => string> = {
  'STATUS.md': (m) => `# ${m.name} — Status\n\n## Current state\n\n<!-- Not yet recorded. -->\n\n## Next actions\n\n`,
  'TASKS.md': (m) => `# ${m.name} — Tasks\n\n`,
  'DECISIONS.md': (m) => `# ${m.name} — Decisions\n\n<!-- Decisions are stored as decision neurons in memory/decision/. Add free-form notes below. -->\n`,
  'ROADMAP.md': (m) => `# ${m.name} — Roadmap\n\n`,
  'ARCHITECTURE.md': (m) => `# ${m.name} — Architecture\n\n`,
  'HISTORY.md': (m) => `# ${m.name} — History\n\n- ${nowIso().slice(0, 10)}: project created\n`,
};

/** Projects are folders under projects/<slug>/. PROJECT.md frontmatter is the project record. */
export class Projects {
  brain: Brain;
  constructor(brain: Brain) { this.brain = brain; }
  get vault() { return this.brain.vault; }

  create(input: Partial<ProjectMeta> & { slug: string; name?: string }): ProjectMeta {
    if (!SLUG.test(input.slug)) throw err('VALIDATION', 'slug must be lowercase letters, digits, dashes');
    const base = `projects/${input.slug}`;
    if (this.vault.exists(`${base}/PROJECT.md`)) throw err('EXISTS', `Project exists: ${input.slug}`);
    const meta: ProjectMeta = { kind: 'project', name: input.name ?? input.slug, slug: input.slug, description: input.description, status: input.status ?? 'active',
      priority: input.priority, started: input.started ?? nowIso().slice(0, 10), goals: input.goals, people: input.people, repo_path: input.repo_path,
      repo_url: input.repo_url, stack: input.stack, depends_on: input.depends_on, tags: input.tags };
    this.vault.write(`${base}/PROJECT.md`, serializeFrontmatter(meta as any, `# ${meta.name}\n\n${meta.description ?? ''}\n`));
    for (const [f, tpl] of Object.entries(FILES)) this.vault.write(`${base}/${f}`, tpl(meta));
    for (const d of ['manuals', 'sessions', 'research', 'attachments']) this.vault.write(`${base}/${d}/.keep`, '');
    for (const f of ['PROJECT.md', ...Object.keys(FILES)]) this.brain.indexer.indexPath(`${base}/${f}`);
    return meta;
  }

  list(): ProjectMeta[] {
    const dir = this.vault.path('projects');
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && this.vault.exists(`projects/${d.name}/PROJECT.md`))
      .map((d) => this.meta(d.name));
  }

  meta(slug: string): ProjectMeta {
    if (!SLUG.test(slug)) throw err('VALIDATION', 'bad project slug');
    const p = `projects/${slug}/PROJECT.md`;
    if (!this.vault.exists(p)) throw err('NO_SUCH_PROJECT', `Project not found: ${slug}`);
    const { data } = parseFrontmatter<ProjectMeta>(this.vault.read(p));
    return { ...data, slug };
  }

  updateMeta(slug: string, patch: Partial<ProjectMeta>) {
    const p = `projects/${slug}/PROJECT.md`;
    const { data, body } = parseFrontmatter(this.vault.read(p));
    const next = { ...data, ...patch, kind: 'project', slug };
    this.vault.write(p, serializeFrontmatter(next, body));
    this.brain.indexer.indexPath(p);
  }

  /** Full status: metadata, STATUS.md, open tasks, decisions, latest handoff, git (if configured). */
  status(slug: string, opts: { git?: boolean } = {}) {
    const meta = this.meta(slug);
    const read = (f: string) => (this.vault.exists(`projects/${slug}/${f}`) ? parseFrontmatter(this.vault.read(`projects/${slug}/${f}`)).body : '');
    const tasks = this.tasks(slug);
    const decisions = this.brain.db.prepare(`SELECT id, title, updated, status FROM neurons WHERE project = ? AND type = 'decision' ORDER BY updated DESC LIMIT 10`).all(slug);
    const handoffs = this.handoffList(slug).slice(0, 3);
    const git = opts.git !== false && meta.repo_path ? gitState(meta.repo_path) : undefined;
    return { meta, status: read('STATUS.md'), open_tasks: tasks.filter((t) => !t.done), done_tasks: tasks.filter((t) => t.done).length, decisions, handoffs, git };
  }

  /** Replace the "Current state" section and optionally next actions; logs to HISTORY.md. */
  setStatus(slug: string, state: string, nextActions?: string[], actor = 'user') {
    this.meta(slug);
    const md = `# ${this.meta(slug).name} — Status\n\n_Updated ${nowIso()} by ${actor}_\n\n## Current state\n\n${state.trim()}\n\n## Next actions\n\n${(nextActions ?? []).map((a) => `- ${a}`).join('\n')}\n`;
    this.vault.write(`projects/${slug}/STATUS.md`, md);
    this.brain.indexer.indexPath(`projects/${slug}/STATUS.md`);
    this.appendHistory(slug, `status updated by ${actor}`);
  }

  appendHistory(slug: string, line: string) {
    const p = `projects/${slug}/HISTORY.md`;
    const cur = this.vault.exists(p) ? this.vault.read(p) : `# History\n\n`;
    this.vault.write(p, cur.trimEnd() + `\n- ${nowIso().slice(0, 16).replace('T', ' ')}: ${line.replace(/\n/g, ' ')}\n`);
    this.brain.indexer.indexPath(p);
  }

  /**
   * Tasks are Markdown checkboxes. Optional metadata lives in readable tokens at the end of the line:
   * `[due:2026-12-10] [p:high] [goal:n_abc] [after:Other task text]`. `text` keeps the full line (backward compatible);
   * `title` is the text without tokens.
   */
  tasks(slug: string): { line: number; done: boolean; text: string; title: string; due?: string; priority?: string; goal?: string; after?: string }[] {
    const p = `projects/${slug}/TASKS.md`;
    if (!this.vault.exists(p)) return [];
    return this.vault.read(p).split('\n').map((l, i) => ({ l, i })).filter(({ l }) => /^\s*[-*] \[[ xX]\] /.test(l))
      .map(({ l, i }) => { const text = l.replace(/^\s*[-*] \[[ xX]\] /, '').trim(); return { line: i + 1, done: /\[[xX]\]/.test(l), text, ...parseTaskTokens(text) }; });
  }

  /** Add a task (optionally with due/priority/goal/after), set done state, edit text/metadata, or remove the first task whose text contains `match`. */
  updateTask(slug: string, op: { add?: string; match?: string; done?: boolean; note?: string; text?: string; due?: string | null; priority?: string | null; goal?: string | null; after?: string | null; remove?: boolean }, actor = 'user') {
    const p = `projects/${slug}/TASKS.md`;
    this.meta(slug);
    let lines = (this.vault.exists(p) ? this.vault.read(p) : `# Tasks\n\n`).split('\n');
    let changed: string;
    if (op.add) {
      if (op.add.includes('\n')) throw err('VALIDATION', 'task must be one line');
      const line = withTokens(op.add, op);
      lines = [...lines.filter((l, i) => i < lines.length - 1 || l !== ''), `- [ ] ${line}`, ''];
      changed = `task added: ${line}`;
    } else if (op.match && (op.remove || op.text !== undefined || op.due !== undefined || op.priority !== undefined || op.goal !== undefined || op.after !== undefined) && op.done === undefined) {
      const idx = lines.findIndex((l) => /^\s*[-*] \[[ xX]\] /.test(l) && l.toLowerCase().includes(op.match!.toLowerCase()));
      if (idx < 0) throw err('NOT_FOUND', `No task matching "${op.match}"`);
      const box = /\[[xX]\]/.test(lines[idx]) ? '[x]' : '[ ]', cur = lines[idx].replace(/^\s*[-*] \[[ xX]\] /, '').trim();
      if (op.remove) { lines.splice(idx, 1); changed = `task removed: ${cur}`; }
      else {
        const t0 = parseTaskTokens(cur), base = op.text !== undefined ? op.text : t0.title;
        if (op.text !== undefined && (!op.text.trim() || op.text.includes('\n'))) throw err('VALIDATION', 'task text must be one non-empty line');
        const merged = withTokens(base, { due: op.due === undefined ? t0.due : op.due, priority: op.priority === undefined ? t0.priority : op.priority, goal: op.goal === undefined ? t0.goal : op.goal, after: op.after === undefined ? t0.after : op.after });
        lines[idx] = `- ${box} ${merged}`; changed = `task edited: ${merged}`;
      }
    } else if (op.match) {
      const idx = lines.findIndex((l) => /^\s*[-*] \[[ xX]\] /.test(l) && l.toLowerCase().includes(op.match!.toLowerCase()));
      if (idx < 0) throw err('NOT_FOUND', `No task matching "${op.match}"`);
      lines[idx] = lines[idx].replace(/\[[ xX]\]/, op.done === false ? '[ ]' : '[x]') + (op.note ? ` — ${op.note.replace(/\n/g, ' ')}` : '');
      changed = `task ${op.done === false ? 'reopened' : 'completed'}: ${lines[idx].replace(/^\s*[-*] \[[ xX]\] /, '')}`;
    } else throw err('VALIDATION', 'add or match required');
    this.vault.write(p, lines.join('\n'));
    this.brain.indexer.indexPath(p);
    this.appendHistory(slug, `${changed} (${actor})`);
    return this.tasks(slug);
  }

  handoffList(slug: string): { path: string; title: string; date: string; agent?: string }[] {
    const rows = this.brain.db.prepare(`SELECT path, title, frontmatter FROM docs WHERE project = ? AND kind = 'handoff' AND ord = 0 ORDER BY path DESC`).all(slug) as any[];
    return rows.map((r) => { const fm = r.frontmatter ? JSON.parse(r.frontmatter) : {}; return { path: r.path, title: r.title, date: fm.date, agent: fm.agent }; });
  }
}

const TOKEN = /\s*\[(due|p|goal|after):([^\]]*)\]/g;
export function parseTaskTokens(text: string): { title: string; due?: string; priority?: string; goal?: string; after?: string } {
  const out: any = {}; const title = text.replace(TOKEN, (_m, k: string, v: string) => { out[k === 'p' ? 'priority' : k] = v.trim(); return ''; }).trim();
  return { title, ...out };
}
function withTokens(title: string, m: { due?: string | null; priority?: string | null; goal?: string | null; after?: string | null }): string {
  const t = title.replace(TOKEN, '').trim();
  if (!t || t.includes('\n')) throw err('VALIDATION', 'task must be one non-empty line');
  if (m.due && !/^\d{4}-\d{2}-\d{2}$/.test(m.due)) throw err('VALIDATION', 'due must be YYYY-MM-DD');
  if (m.priority && !['low', 'normal', 'high'].includes(m.priority)) throw err('VALIDATION', 'priority must be low, normal or high');
  if (m.goal && !/^[\w-]+$/.test(m.goal)) throw err('VALIDATION', 'invalid goal id');
  if (m.after && /[\]\n]/.test(m.after)) throw err('VALIDATION', 'invalid dependency');
  return [t, m.due ? `[due:${m.due}]` : '', m.priority && m.priority !== 'normal' ? `[p:${m.priority}]` : '', m.goal ? `[goal:${m.goal}]` : '', m.after ? `[after:${m.after}]` : ''].filter(Boolean).join(' ');
}
