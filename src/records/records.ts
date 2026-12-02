import { err } from '../core/errors.ts';
import type { Brain } from '../brain.ts';

/**
 * Personal records (goals, milestones, people, health, learning, research) are ordinary neurons with a fixed `type`,
 * so they share the schema, provenance, history, privacy, sync and search of every other memory. This module adds the
 * per-kind validation, defaults and actions; the HTTP layer and the UI only call it.
 *
 * Conventions (documented in FEATURE_STATUS.md):
 *  - done state is the tag `done` (goal: `completed`); history lines live in a dated section of the content.
 *  - goal target date = valid_to; health record date = valid_from; person relationship label = entity;
 *    learning subject = entity, topic = topics[0]; health subtype = entity.
 */
export const KINDS = ['goal', 'milestone', 'person', 'health', 'learning', 'research'] as const;
export type Kind = typeof KINDS[number];
export const HEALTH_SUBTYPES = ['observation', 'appointment', 'medication', 'document', 'note'] as const;
export const LEARNING_STATES = ['to-learn', 'learning', 'review', 'learned'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ');

export interface RecordInput { title: string; content?: string; tags?: string[]; project?: string; importance?: number; privacy?: string; source?: string; confidence?: number;
  date?: string; target?: string; subtype?: string; relation?: string; subject?: string; topic?: string; goal?: string; person?: string; state?: string }

export function kindOf(brain: Brain, id: string): Kind {
  const t = (brain.db.prepare('SELECT type FROM neurons WHERE id = ?').get(id) as any)?.type;
  if (!t) throw err('NOT_FOUND', `No record ${id}`);
  if (!(KINDS as readonly string[]).includes(t)) throw err('VALIDATION', `${id} is a ${t}, not a personal record`);
  return t as Kind;
}
const need = (c: boolean, m: string) => { if (!c) throw err('VALIDATION', m); };

export function createRecord(brain: Brain, kind: Kind, i: RecordInput, actor: { by: 'user' | 'agent' | 'import'; agent?: string; via?: string } = { by: 'user' }) {
  need((KINDS as readonly string[]).includes(kind), `kind must be one of ${KINDS.join(', ')}`);
  need(!!i?.title?.trim(), 'A title is required');
  if (i.date) need(DATE.test(i.date), 'date must be YYYY-MM-DD');
  if (i.target) need(DATE.test(i.target), 'target must be YYYY-MM-DD');
  const tags = [...(i.tags ?? [])];
  const n: any = { type: kind, title: i.title.trim(), content: i.content?.trim() || undefined, tags, project: i.project || undefined, importance: i.importance, confidence: i.confidence, source: i.source || undefined };
  if (kind === 'goal') { n.valid_to = i.target || undefined; n.content = n.content ?? ''; }
  if (kind === 'health') {
    const sub = i.subtype || 'note'; need((HEALTH_SUBTYPES as readonly string[]).includes(sub), `health subtype must be one of ${HEALTH_SUBTYPES.join(', ')}`);
    n.entity = sub; n.valid_from = i.date || today(); n.privacy = i.privacy || 'sensitive';   // private by default; never inferred or summarised
    tags.push('health');
  }
  if (kind === 'person') { n.entity = i.relation || undefined; }
  if (kind === 'learning') { n.entity = i.subject || undefined; if (i.topic) n.topics = [i.topic]; const st = i.state || 'to-learn'; need((LEARNING_STATES as readonly string[]).includes(st), `state must be one of ${LEARNING_STATES.join(', ')}`); tags.push(st); }
  if (kind === 'milestone') { need(!!i.goal || !!i.project, 'A milestone needs a goal or a project'); n.valid_to = i.target || undefined; }
  if (i.privacy && kind !== 'health') n.privacy = i.privacy;
  n.tags = [...new Set(tags)];
  if (kind === 'milestone' || i.goal || i.person) {
    const to = i.goal || i.person!; kindOf(brain, to); // referential integrity: the target must exist and be a record
    n.links = [{ rel: kind === 'milestone' ? 'part_of' : i.goal ? 'part_of' : 'related_to', to, status: 'confirmed' }];
  }
  return brain.neurons.create(n, actor as any);
}

export function listRecords(brain: Brain, kind: Kind, o: { status?: string; q?: string; project?: string; limit?: number } = {}) {
  need((KINDS as readonly string[]).includes(kind), 'unknown kind');
  const where = ['type = ?'], args: any[] = [kind];
  if (o.status) { where.push('status = ?'); args.push(o.status); } else where.push("status IN ('active','proposed')");
  if (o.project) { where.push('project = ?'); args.push(o.project); }
  if (o.q) { where.push('(title LIKE ? OR content LIKE ?)'); args.push(`%${o.q}%`, `%${o.q}%`); }
  const rows = brain.db.prepare(`SELECT id, type, title, content, status, project, importance, privacy, entity, topics, tags, valid_from, valid_to, updated, created FROM neurons WHERE ${where.join(' AND ')} ORDER BY ${kind === 'health' ? 'valid_from DESC, updated DESC' : 'updated DESC'} LIMIT ?`).all(...args, Math.min(o.limit ?? 200, 500)) as any[];
  const parse = (j: any) => { try { return JSON.parse(j ?? '[]') ?? []; } catch { return []; } };
  return rows.map((r) => ({ ...r, tags: parse(r.tags), topics: parse(r.topics), ...(kind === 'goal' ? { progress: goalProgress(brain, r.id) } : {}) }));
}

export function milestonesOf(brain: Brain, goalId: string) {
  const rows = brain.db.prepare(`SELECT n.id, n.title, n.status, n.valid_to, n.tags, n.updated FROM edges e JOIN neurons n ON n.id = e.src WHERE e.dst = ? AND e.rel = 'part_of' AND n.type = 'milestone' AND n.status IN ('active','proposed') ORDER BY n.valid_to IS NULL, n.valid_to, n.created`).all(goalId) as any[];
  return rows.map((r) => { const tags = JSON.parse(r.tags ?? '[]') as string[]; return { id: r.id, title: r.title, target: r.valid_to ?? undefined, done: tags.includes('done'), updated: r.updated }; });
}
/** Progress is only what is recorded: done milestones / milestones. No milestones → null (never an invented percentage). */
export function goalProgress(brain: Brain, id: string) {
  const ms = milestonesOf(brain, id), done = ms.filter((m) => m.done).length;
  return { milestones: ms.length, done, percent: ms.length ? Math.round((done / ms.length) * 100) : null };
}
export function goalTasks(brain: Brain, goalId: string) {
  return brain.projects.list().flatMap((p: any) => brain.projects.tasks(p.slug).filter((t: any) => t.goal === goalId).map((t: any) => ({ ...t, project: p.slug })));
}
export function detail(brain: Brain, id: string) {
  const kind = kindOf(brain, id), n: any = brain.neurons.get(id);
  return { ...n, kind, ...(kind === 'goal' ? { progress: goalProgress(brain, id), milestones: milestonesOf(brain, id), tasks: goalTasks(brain, id), completed: (n.tags ?? []).includes('completed') } : {}),
    ...(kind === 'person' ? { mentions: brain.db.prepare(`SELECT n.id, n.type, n.title, n.updated FROM edges e JOIN neurons n ON n.id = e.src WHERE e.dst = ? AND n.status = 'active' ORDER BY n.updated DESC LIMIT 50`).all(id) } : {}) };
}

export function updateRecord(brain: Brain, id: string, p: Partial<RecordInput> & { status?: string }, expected?: string, actor: any = { by: 'user' }) {
  const kind = kindOf(brain, id), cur: any = brain.neurons.get(id), patch: any = {};
  if (p.title !== undefined) { need(!!p.title.trim(), 'A title is required'); patch.title = p.title.trim(); }
  if (p.content !== undefined) patch.content = p.content;
  if (p.tags !== undefined) patch.tags = [...new Set([...(p.tags ?? []), ...(cur.tags ?? []).filter((t: string) => ['done', 'completed', 'health', ...LEARNING_STATES].includes(t) && !(p.tags ?? []).some((x) => x === t))])];
  for (const k of ['project', 'importance', 'privacy', 'source', 'confidence', 'status'] as const) if ((p as any)[k] !== undefined) patch[k] = (p as any)[k] || undefined;
  if (p.target !== undefined) { need(!p.target || DATE.test(p.target), 'target must be YYYY-MM-DD'); patch.valid_to = p.target || undefined; }
  if (p.date !== undefined) { need(!p.date || DATE.test(p.date), 'date must be YYYY-MM-DD'); patch.valid_from = p.date || undefined; }
  if (p.subtype !== undefined) { need(kind === 'health' && (HEALTH_SUBTYPES as readonly string[]).includes(p.subtype), 'invalid health subtype'); patch.entity = p.subtype; }
  if (p.relation !== undefined) patch.entity = p.relation || undefined;
  if (p.subject !== undefined) patch.entity = p.subject || undefined;
  if (p.topic !== undefined) patch.topics = p.topic ? [p.topic] : [];
  if (p.state !== undefined) { need(kind === 'learning' && (LEARNING_STATES as readonly string[]).includes(p.state), 'invalid learning state'); patch.tags = [...new Set([...(patch.tags ?? cur.tags ?? []).filter((t: string) => !(LEARNING_STATES as readonly string[]).includes(t)), p.state])]; }
  return brain.neurons.update(id, patch, actor, expected);
}

/** Append a dated line to a named section of the record (goal progress log, person interactions, learning questions…). */
export function addLog(brain: Brain, id: string, section: string, text: string, actor: any = { by: 'user' }) {
  kindOf(brain, id); need(!!text?.trim(), 'Nothing to record'); need(/^[A-Za-z][A-Za-z ]{0,40}$/.test(section), 'invalid section');
  const cur: any = brain.neurons.get(id), head = `## ${section}`, line = `- ${stamp()} — ${text.trim().replace(/\n+/g, ' ')}`;
  const c = (cur.content ?? '').replace(/\s+$/, '');
  const next = c.includes(head) ? c.replace(new RegExp(`(${head}\\n(?:- .*\\n?)*)`), (m: string) => m.replace(/\s+$/, '') + '\n' + line + '\n') : `${c}${c ? '\n\n' : ''}${head}\n${line}\n`;
  return brain.neurons.update(id, { content: next }, actor);
}

/** Mark done / reopen. Goals use `completed`, everything else `done`; both leave a history line. */
export function setDone(brain: Brain, id: string, done: boolean, actor: any = { by: 'user' }) {
  const kind = kindOf(brain, id), tag = kind === 'goal' ? 'completed' : 'done', cur: any = brain.neurons.get(id), tags = new Set<string>(cur.tags ?? []);
  done ? tags.add(tag) : tags.delete(tag);
  brain.neurons.update(id, { tags: [...tags] }, actor);
  if (kind === 'goal' || kind === 'milestone') addLog(brain, id, 'Progress log', done ? 'Marked completed' : 'Reopened', actor);
  return detail(brain, id);
}
export const archiveRecord = (brain: Brain, id: string) => { kindOf(brain, id); return { archived_to: brain.neurons.archive(id) }; };
