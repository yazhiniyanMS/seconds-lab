import { z } from 'zod';
import { err } from '../core/errors.ts';
import { estimateTokens } from '../core/text.ts';
import { canReadProject, canWriteProject, type Capability } from '../security/permissions.ts';
import { timeline, type EventKind } from '../graph/timeline.ts';
import { manualFreshness } from '../projects/manuals.ts';
import { codeSummary } from '../projects/lifecycle.ts';
import { ENTRY_TYPES } from '../projects/sessions.ts';
import { provenanceFor, type Attribution } from '../memory/agentwrite.ts';
import type { Brain } from '../brain.ts';

/** Shared helpers handed over by createMcpServer (keeps permission/audit logic in one place). */
export interface ToolCtx {
  server: unknown; brain: Brain;
  tool: (name: string, description: string, schema: z.ZodRawShape, kind: 'read' | 'write', fn: (args: any, c: Capability) => unknown, target?: (a: any) => string | undefined) => void;
  agent: () => string; cap: () => Capability;
  privacyFor: (c: Capability, sensitive?: boolean) => any[];
  guardRef: (c: Capability, ref: string, sensitive?: boolean) => any;
  filterHits: (c: Capability, hits: any[]) => any[];
  writeGate: (c: Capability, project?: string) => boolean;
  sens: z.ZodTypeAny; neuronFields: z.ZodRawShape; attribution: z.ZodTypeAny;
  save: (a: any, c: Capability, origin: string) => unknown;
}

const LIMIT = 50;
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'project slug');

/** Milestone 6 tool surface: retrieval, relationships, timeline, sessions, project intelligence. */
export function registerExtendedTools(x: ToolCtx) {
  const { brain, tool, agent, guardRef, privacyFor, filterHits, writeGate, sens, neuronFields, attribution, save } = x;
  const readProject = (c: Capability, p: string) => { if (!canReadProject(c, p)) throw err('PERMISSION_DENIED', `No read access to project ${p}`); brain.projects.meta(p); };

  // ---------- Retrieval ----------
  tool('memory_retrieve', 'Fetch several memories/documents by ref in one call (max 20). Each item is permission-checked; failures are reported per ref.', {
    refs: z.array(z.string().min(3).max(500)).min(1).max(20), include_sensitive: sens,
  }, 'read', (a, c) => ({ items: a.refs.map((ref: string) => {
    try {
      const it = guardRef(c, ref, a.include_sensitive);
      if (it.kind === 'neuron') { const n = brain.neurons.get(ref); return { ref, ...n, path: n.path }; }
      return { ref, kind: it.kind, title: it.title, heading: it.heading, path: it.path, lines: it.lines, project: it.project, content: it.content };
    } catch (e) { return { ref, error: (e as any).code ?? 'ERROR', message: (e as Error).message }; }
  }) }), (a) => a.refs.join(','));

  tool('memory_related', 'Memories connected to a memory/document through the knowledge graph (bounded, cycle-safe), with relationship types and direction.', {
    ref: z.string().min(3).max(500), depth: z.number().int().min(1).max(2).optional(), rels: z.array(z.string()).max(20).optional(), limit: z.number().int().min(1).max(LIMIT).optional(),
  }, 'read', (a, c) => {
    guardRef(c, a.ref);
    const g = brain.gq.neighborhood(a.ref, a.depth ?? 1, { rels: a.rels }, { nodes: (a.limit ?? 20) + 1, edges: 500 });
    const allowed = new Set(privacyFor(c));
    const nodes = g.nodes.filter((n) => n.id !== a.ref && canReadProject(c, n.project ?? undefined) && (n.kind !== 'neuron' || allowed.has((brain.search.load(n.id)?.privacy ?? 'normal') as any)));
    const ids = new Set([a.ref, ...nodes.map((n) => n.id)]);
    return { center: a.ref, truncated: g.truncated, related: nodes.map((n) => ({ ref: n.id, title: n.label, type: n.type, project: n.project, hops: n.hop, status: n.status,
      via: g.edges.filter((e) => (e.src === n.id || e.dst === n.id) && ids.has(e.src) && ids.has(e.dst)).slice(0, 4).map((e) => `${e.src === n.id ? '←' : '→'} ${e.rel}${e.status === 'proposed' ? ' (unconfirmed)' : ''}`) })) };
  }, (a) => a.ref);

  tool('memory_timeline', 'How knowledge changed over time: created/updated/superseded memories, decisions, milestones, relationships added, session handoffs. Paginated.', {
    since: z.string().max(30).optional(), until: z.string().max(30).optional(), project: slug.optional(),
    kinds: z.array(z.enum(['created', 'updated', 'superseded', 'decision', 'milestone', 'link', 'handoff'])).optional(), limit: z.number().int().min(1).max(200).optional(), offset: z.number().int().min(0).max(5000).optional(),
  }, 'read', (a, c) => {
    if (a.project) readProject(c, a.project);
    const t = timeline(brain.db, { since: a.since, until: a.until, project: a.project, kinds: a.kinds as EventKind[], limit: 2000 });
    const allowed = new Set(privacyFor(c));
    const visible = t.events.filter((e) => canReadProject(c, e.project ?? undefined) && (e.ref.startsWith('doc:') || allowed.has((brain.search.load(e.ref)?.privacy ?? 'normal') as any)));
    const off = a.offset ?? 0, lim = a.limit ?? 50;
    return { total: visible.length, offset: off, next_offset: off + lim < visible.length ? off + lim : null, events: visible.slice(off, off + lim), buckets: t.buckets };
  }, (a) => a.project);

  // ---------- Writing ----------
  tool('memory_create', 'Create an attributed memory. Never overwrites: a near-identical memory returns duplicate_of; a conflicting fact keeps the existing record, stores yours as unconfirmed with a contradicts link, and queues a resolution for the user. Set attribution.origin truthfully.',
    { ...neuronFields, attribution, allow_duplicate: z.boolean().optional() }, 'write', (a, c) => save(a, c, 'generated'), (a) => a.project);

  tool('memory_unlink', 'Remove a relationship (frontmatter relationships on the source memory). Requires direct write permission for the project.', {
    src: z.string().min(3), rel: z.string().min(2).max(40), dst: z.string().min(3), reason: z.string().min(1).max(500), attribution,
  }, 'write', (a, c) => {
    const s = guardRef(c, a.src);
    if (s.kind !== 'neuron') throw err('VALIDATION', 'src must be a memory id');
    if (!writeGate(c, s.project ?? undefined)) throw err('PERMISSION_DENIED', 'memory_unlink requires direct write permission; use memory_propose to suggest the change');
    brain.neurons.unlink(a.src, a.rel, a.dst, { ...provenanceFor(agent(), a.attribution as Attribution), via: a.reason });
    return { unlinked: true };
  }, (a) => a.src);

  tool('memory_consolidate', 'Propose merging near-duplicate memories into one (always queued for user review; originals are kept and marked superseded only on approval, with derived_from links).', {
    ids: z.array(z.string().min(3)).min(2).max(10), title: z.string().min(1).max(300), content: z.string().min(1).max(20000), reason: z.string().min(1).max(1000), attribution,
  }, 'write', (a, c) => {
    const items = a.ids.map((id: string) => guardRef(c, id));
    if (items.some((i: any) => i.kind !== 'neuron')) throw err('VALIDATION', 'only memories can be consolidated');
    const types = new Set(items.map((i: any) => i.type));
    const project = items[0].project ?? undefined;
    if (!canWriteProject(c, project)) throw err('PERMISSION_DENIED', `No write access to ${project ?? 'unscoped memory'}`);
    const p = brain.inbox.propose({ kind: 'merge', title: `Consolidate ${a.ids.length} memories: ${a.title}`, reason: a.reason, evidence: (a.attribution as Attribution)?.evidence,
      merge: { ids: a.ids, title: a.title, content: a.content, type: [...types][0] as string } }, provenanceFor(agent(), a.attribution as Attribution, project));
    return { queued_for_review: true, proposal: p.id, mixed_types: types.size > 1 || undefined };
  }, (a) => a.ids.join(','));

  // ---------- Projects ----------
  tool('project_get', 'Everything about one project in one call: metadata, current status, open tasks, decisions, manuals with freshness, code analysis summary, recent sessions, git state.', {
    project: slug,
  }, 'read', (a, c) => {
    readProject(c, a.project);
    const st = brain.projects.status(a.project);
    const manuals = brain.db.prepare(`SELECT DISTINCT path, title FROM docs WHERE project = ? AND kind = 'manual'`).all(a.project) as any[];
    const fresh = new Map(manualFreshness(brain).map((f) => [f.path, f]));
    const code = codeSummary(brain, a.project);
    return { ...st, manuals: manuals.map((m) => ({ ...m, freshness: fresh.get(m.path)?.status ?? 'hand-written', commits_since: fresh.get(m.path)?.commits_since })),
      code: code ? { files: code.analysis.files, analyzed_at: code.analysis.analyzed_at, head: code.analysis.head, languages: code.langs } : null,
      sessions: brain.sessions.list({ project: a.project, limit: 5 }) };
  }, (a) => a.project);

  tool('project_search', 'Find projects by name, description, stack or content, and the most relevant project knowledge for a query.', {
    query: z.string().min(1).max(300), limit: z.number().int().min(1).max(20).optional(),
  }, 'read', async (a, c) => {
    const q = a.query.toLowerCase();
    const projects = brain.projects.list().filter((p) => canReadProject(c, p.slug)).map((p) => ({ p, score: [p.slug, p.name, p.description, ...(p.stack ?? []), ...(p.tags ?? [])].filter(Boolean).join(' ').toLowerCase().split(/\W+/).filter((w) => w && q.includes(w)).length }))
      .filter((x) => x.score > 0).sort((u, v) => v.score - u.score).map((x) => ({ slug: x.p.slug, name: x.p.name, status: x.p.status, description: x.p.description, stack: x.p.stack }));
    const r = await brain.search.search(a.query, { privacy: privacyFor(c), limit: a.limit ?? 10 });
    const byProject = new Map<string, number>(); for (const h of r.hits) if (h.project) byProject.set(h.project, (byProject.get(h.project) ?? 0) + h.score);
    return { projects, projects_by_relevant_knowledge: [...byProject.entries()].filter(([p]) => canReadProject(c, p)).sort((u, v) => v[1] - u[1]).map(([p, s]) => ({ project: p, score: Math.round(s * 1000) / 1000 })), results: filterHits(c, r.hits) };
  });

  tool('project_manual_search', 'Search a project\'s technical manuals (architecture, API surface, development guide, history, hand-written manuals). Returns sections with file:line provenance.', {
    project: slug, query: z.string().min(1).max(300), limit: z.number().int().min(1).max(20).optional(),
  }, 'read', async (a, c) => {
    readProject(c, a.project);
    const r = await brain.search.search(a.query, { project: a.project, strictProject: true, kinds: ['manual'], privacy: privacyFor(c), limit: a.limit ?? 8 });
    return { results: r.hits.map((h) => ({ ref: h.ref, title: h.hierarchy?.join(' › ') ?? h.title, path: h.path, lines: h.lines, score: h.score, snippet: h.snippet, why: h.why })) };
  }, (a) => a.project);

  tool('project_manual_get', 'Read a project manual: table of contents (with token sizes and freshness) or one section by anchor/heading.', {
    project: slug, manual: z.string().min(1).max(120).describe('File name (e.g. architecture.md) or vault path'), section: z.string().max(200).optional(),
  }, 'read', (a, c) => {
    readProject(c, a.project);
    const path = a.manual.includes('/') ? a.manual : `projects/${a.project}/manuals/${a.manual}`;
    if (!path.startsWith(`projects/${a.project}/`)) throw err('PERMISSION_DENIED', 'manual is outside this project');
    brain.vault.path(path);
    const rows = brain.db.prepare(`SELECT ref, heading, anchor, content, start_line, end_line, hierarchy FROM docs WHERE path = ? ORDER BY ord`).all(path) as any[];
    if (!rows.length) throw err('NOT_FOUND', `No manual ${path}`);
    const f = manualFreshness(brain).find((m) => m.path === path);
    if (!a.section) return { path, freshness: f?.status ?? 'hand-written', changed_sources: f?.changed, toc: rows.map((r) => ({ anchor: r.anchor, heading: (JSON.parse(r.hierarchy ?? '[]') as string[]).join(' › ') || r.heading, tokens: estimateTokens(r.content), lines: [r.start_line, r.end_line] })) };
    const s = rows.find((r) => r.anchor === a.section || r.heading.toLowerCase() === a.section!.toLowerCase());
    if (!s) throw err('NOT_FOUND', `No section ${a.section}; call without section for the table of contents`);
    return { path, ref: s.ref, heading: s.heading, lines: [s.start_line, s.end_line], freshness: f?.status ?? 'hand-written', content: s.content };
  }, (a) => a.project);

  tool('project_update_status', 'Set a project\'s current state and next actions (STATUS.md). Queued for review unless the agent has direct write permission.', {
    project: slug, state: z.string().min(1).max(8000), next_actions: z.array(z.string().max(300)).max(30).optional(), attribution,
  }, 'write', (a, c) => {
    if (writeGate(c, a.project)) { brain.projects.setStatus(a.project, a.state, a.next_actions, agent()); return { updated: true }; }
    const body = `# ${brain.projects.meta(a.project).name} — Status\n\n## Current state\n\n${a.state}\n\n## Next actions\n\n${(a.next_actions ?? []).map((s: string) => `- ${s}`).join('\n')}\n`;
    const p = brain.inbox.propose({ kind: 'manual_update', title: `Status update for ${a.project}`, target: `projects/${a.project}/STATUS.md`, content: body, reason: `project_update_status from ${agent()}` }, provenanceFor(agent(), a.attribution as Attribution, a.project));
    return { queued_for_review: true, proposal: p.id };
  }, (a) => a.project);

  // ---------- Sessions ----------
  const sessionWrite = (c: Capability, project: string) => { if (!canWriteProject(c, project)) throw err('PERMISSION_DENIED', `No write access to project ${project}`); };
  tool('session_start', 'Start a work session on a project. Record progress with session_update as you work and finish with session_handoff so another agent can resume.', {
    project: slug, objective: z.string().min(1).max(2000), state: z.string().max(8000).optional().describe('Initial state of the work'), provider: z.string().max(60).optional(), model: z.string().max(80).optional(),
  }, 'write', (a, c) => { sessionWrite(c, a.project); const s = brain.sessions.start(a.project, { objective: a.objective, agent: agent(), provider: a.provider, model: a.model, state: a.state }); return { session_id: s.id, project: s.project, started: s.started, git_start: s.git_start }; }, (a) => a.project);

  tool('session_get', 'Read a session record: objective, status, current state and all recorded entries.', {
    session_id: z.string().regex(/^s_[a-z0-9]+$/),
  }, 'read', (a, c) => { const s = brain.sessions.get(a.session_id); readProject(c, s.project); return s; }, (a) => a.session_id);

  tool('session_update', `Append entries to an active session and/or update its current state. Entry types: ${ENTRY_TYPES.join(', ')}.`, {
    session_id: z.string().regex(/^s_[a-z0-9]+$/), state: z.string().max(8000).optional(),
    entries: z.array(z.object({ type: z.enum(ENTRY_TYPES), text: z.string().min(1).max(4000) }).strict()).max(50).optional(),
  }, 'write', (a, c) => { const s0 = brain.sessions.get(a.session_id); sessionWrite(c, s0.project); const s = brain.sessions.update(a.session_id, { entries: a.entries, state: a.state }, agent()); return { session_id: s.id, entries: s.entries.length, updated: s.updated }; }, (a) => a.session_id);

  tool('session_handoff', 'End a session and generate its handoff from the recorded entries plus git state. The next agent resumes with project_resume.', {
    session_id: z.string().regex(/^s_[a-z0-9]+$/), summary: z.string().max(4000).optional(), next_actions: z.array(z.string().max(300)).max(30).optional(), abandoned: z.boolean().optional(),
  }, 'write', (a, c) => { const s0 = brain.sessions.get(a.session_id); sessionWrite(c, s0.project); const r = brain.sessions.handoff(a.session_id, { summary: a.summary, next_actions: a.next_actions, status: a.abandoned ? 'abandoned' : 'ended' }, agent()); return { session_id: r.session.id, status: r.session.status, handoff: r.handoff }; }, (a) => a.session_id);

  tool('session_recover', 'Close a session that stopped without a handoff (crash, usage limit, closed window). Generates an interrupted handoff from its recorded entries only; nothing is invented.', {
    session_id: z.string().regex(/^s_[a-z0-9]+$/),
  }, 'write', (a, c) => { const s0 = brain.sessions.get(a.session_id); sessionWrite(c, s0.project); const r = brain.sessions.recover(a.session_id, agent()); return { session_id: r.session.id, status: r.session.status, handoff: r.handoff }; }, (a) => a.session_id);

  tool('session_list', 'List work sessions (newest first), optionally for one project or status.', {
    project: slug.optional(), status: z.enum(['active', 'ended', 'abandoned']).optional(), limit: z.number().int().min(1).max(100).optional(),
  }, 'read', (a, c) => { if (a.project) readProject(c, a.project); return { sessions: brain.sessions.list({ project: a.project, status: a.status, limit: a.limit ?? 20 }).filter((s) => canReadProject(c, s.project)) }; }, (a) => a.project);
  tool('today_overview', 'The user\'s priorities right now, computed from the vault with evidence: next actions across active projects (from handoffs, blockers and open tasks), goal momentum (moving/quiet/stalled), pending reviews, interrupted sessions and insights. Use it to suggest what to work on.', {
    limit: z.number().int().min(1).max(20).optional(),
  }, 'read', async (a, c) => {
    const { today } = await import('../intelligence/intelligence.ts');
    const t = await today(brain);
    const ok = (p?: string | null) => canReadProject(c, p ?? undefined);
    return { ...t, next_actions: t.next_actions.filter((n) => ok(n.project)).slice(0, a.limit ?? 8), recent: t.recent.filter((r: any) => ok(r.project)),
      goals: Object.fromEntries(Object.entries(t.goals).map(([k, v]) => [k, (v as any[]).filter((g) => ok(g.project))])) };
  });
}
