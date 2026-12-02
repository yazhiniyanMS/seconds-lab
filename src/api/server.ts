import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BrainError, err } from '../core/errors.ts';
import { apiToken, tokenOk } from './token.ts';
import { findKey, toolClient, callTool, createKey, listKeys, revokeKey } from './keys.ts';
import { AutomationRunner, loadAutomations, listPlugins, ACTIONS, EVENTS } from '../automation/automation.ts';
import { healthReport } from '../health/health.ts';
import { syncStatus, findConflicts, resolveConflict, lineDiff, type Resolution } from '../sync/sync.ts';
import { manualFreshness } from '../projects/manuals.ts';
import { createHandoff } from '../projects/handoff.ts';
import { resume, interruptedSessions } from '../projects/resume.ts';
import { mcpConfigs, KNOWN_CLIENTS } from '../mcp/config.ts';
import { loadCapability } from '../security/permissions.ts';
import { TOOL_NAMES } from '../mcp/server.ts';
import { parseFrontmatter } from '../core/frontmatter.ts';
import { backup } from '../backup/backup.ts';
import { appHome } from '../vault/home.ts';
import { join } from 'node:path';
import type { Brain } from '../brain.ts';
import { parseFilter } from '../graph/query.ts';
import { discover } from '../graph/discovery.ts';
import { timeline, type EventKind } from '../graph/timeline.ts';
import { loadGraphState, saveGraphState, resetGraphState } from '../graph/state.ts';
import { nodeDetail } from '../graph/detail.ts';
import { validateRel } from '../neurons/schema.ts';
import { discoverModels, MODEL_PROFILES } from '../search/embeddings.ts';
import { loadUiState, saveUiState } from '../vault/uistate.ts';
import { CATEGORIES } from '../context/context.ts';
import { listClients, clientStatus, install as mcpInstall, uninstall as mcpUninstall, setAccess as mcpSetAccess, testClient as mcpTest, history as mcpHistory } from '../mcp/clients.ts';
import { disconnectProvider, detectLocal, identity as providerIdentity, listProviders, saveProvider, removeProvider, setDefaults, getProvider, testProvider, listModels } from '../ai/providers.ts';
import { ask as aiAsk, proposeFromText } from '../ai/assistant.ts';
import { KINDS, createRecord, listRecords, detail as recordDetail, updateRecord, addLog, setDone, archiveRecord, type Kind } from '../records/records.ts';
import { previewImport, commitImport } from '../inbox/import.ts';
import { importRepo, reindexProject, removeProject, codeSummary } from '../projects/lifecycle.ts';
import { generateManuals, GENERATORS } from '../projects/generators.ts';
import { mcpHttpHandler, mcpToken } from '../mcp/http.ts';
import { deviceConfig, saveDeviceConfig } from '../vault/home.ts';
import { SyncService } from '../sync/service.ts';
import { DeviceRegistry } from '../sync/devices.ts';
import { setupSync, startPairing, checkPairing, approvePairing, revokeDevice } from '../sync/pairing.ts';
import QRCode from 'qrcode';
import { stringify as yamlStringify, parse as yamlParse } from 'yaml';

const USER = { by: 'user' as const };
const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);
const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 200) : undefined);
const MAX_BODY = 2 * 1024 * 1024;
const EDITABLE = /\.(md|markdown|txt)$/i;

type Handler = (q: URLSearchParams, body: any, m: RegExpMatchArray) => unknown | Promise<unknown>;

/**
 * Local HTTP API + UI. Security model (see SECURITY.md):
 *  - binds 127.0.0.1 only; Host header must be loopback (blocks DNS rebinding)
 *  - every /api call needs the per-device bearer token; cross-origin requests are rejected
 *  - request body limit, simple rate limit, vault path confinement
 *  - the API acts as the local user (full capability); agents use MCP, which is permission-scoped
 */
export async function startApi(brain: Brain, opts: { port?: number; host?: string; sync?: SyncService } = {}): Promise<{ url: string; base: string; server: Server; token: string; close: () => Promise<void>; sync: SyncService; automations: AutomationRunner }> {
  const token = apiToken();
  const host = opts.host ?? '127.0.0.1';
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw err('UNSAFE_BIND', 'API binds to loopback only');
  const ui = readFileSync(fileURLToPath(new URL('../ui/index.html', import.meta.url)), 'utf8');
  const routes: [string, RegExp, Handler][] = [];
  const on = (method: string, path: string, h: Handler) => routes.push([method, new RegExp(`^${path}$`), h]);

  on('GET', '/api/status', () => ({ vault: brain.vault.root, name: brain.vault.meta.name, graph: brain.graph.stats(), projects: brain.projects.list().length,
    inbox: brain.inbox.list().length, semantic: brain.embeddings ? brain.embeddings.coverage() : 'disabled', sync: (({ conflict_list, ...s }) => s)(syncStatus(brain)) }));
  on('GET', '/api/overview', () => {
    const recent = brain.neurons.list({ limit: 12 });
    const goals = brain.db.prepare(`SELECT id, title, status, project FROM neurons WHERE type = 'goal' AND status = 'active' ORDER BY importance DESC LIMIT 8`).all();
    const sessions = brain.db.prepare(`SELECT path, title, project, frontmatter FROM docs WHERE kind = 'handoff' AND ord = 0 ORDER BY path DESC LIMIT 8`).all()
      .map((r: any) => ({ path: r.path, title: r.title, project: r.project, ...(r.frontmatter ? (({ date, agent }) => ({ date, agent }))(JSON.parse(r.frontmatter)) : {}) }));
    const h = healthReport(brain);
    return { recent, goals, sessions, projects: brain.projects.list(), inbox: brain.inbox.list().slice(0, 8), health: { total: h.findings.length, summary: h.summary,
      errors: h.findings.filter((f) => f.severity === 'error').length }, sync: (({ conflict_list, ...s }) => s)(syncStatus(brain)) };
  });
  const searchOpts = (q: URLSearchParams) => ({ project: q.get('project') || undefined, kinds: q.get('kinds')?.split(',').filter(Boolean), types: q.get('types')?.split(',').filter(Boolean),
    limit: Number(q.get('limit') ?? 20), offset: Number(q.get('offset') ?? 0), mode: (q.get('mode') || undefined) as any, includeProposed: q.get('proposed') === '1',
    includeSuperseded: q.get('superseded') === '1', privacy: q.get('sensitive') ? ['public', 'normal', 'sensitive', 'secret'] as any : undefined });
  on('GET', '/api/search', async (q) => brain.search.search(q.get('q') ?? '', searchOpts(q)));
  const ctxReq = (b: any) => ({ task: String(b.task ?? ''), project: b.project || undefined, person: b.person || undefined, preset: b.preset || undefined,
    budget: b.budget ? Number(b.budget) : undefined, maxTier: b.maxTier !== undefined && b.maxTier !== '' ? Number(b.maxTier) : undefined,
    maxNeurons: num(b.maxNeurons), maxChunks: num(b.maxChunks), maxManuals: num(b.maxManuals), maxHistory: num(b.maxHistory), graphDepth: num(b.graphDepth),
    include: arr(b.include), exclude: arr(b.exclude), excludeCategories: arr(b.excludeCategories)?.filter((c: string) => (CATEGORIES as readonly string[]).includes(c)) as any,
    mode: b.mode || undefined, since: b.since || undefined, until: b.until || undefined });
  on('POST', '/api/context', async (_q, b) => brain.context.build(ctxReq(b)));
  on('POST', '/api/context/expand', (_q, b) => brain.context.expand(String(b.ref ?? ''), { surrounding: num(b.surrounding) }));
  on('PUT', '/api/context/presets', (_q, b) => {
    const name = String(b.name ?? '');
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(name)) throw new BrainError('VALIDATION', 'preset name: lowercase letters, digits, dashes');
    const p = b.preset ?? {};
    const preset = { budget: Math.max(100, Math.min(Number(p.budget) || 2500, 200000)), maxTier: Math.max(0, Math.min(Number(p.maxTier ?? 3), 4)), perTier: Array.isArray(p.perTier) && p.perTier.length === 5 ? p.perTier.map(Number) : [0.1, 0.25, 0.4, 0.4, 0.2],
      maxNeurons: num(p.maxNeurons), maxChunks: num(p.maxChunks), maxManuals: num(p.maxManuals), maxHistory: num(p.maxHistory), graphDepth: num(p.graphDepth), exclude: arr(p.exclude), description: p.description ? String(p.description).slice(0, 200) : undefined };
    const raw = yamlParse(brain.vault.read('system/settings.yaml')) ?? {};
    raw.context = raw.context ?? {}; raw.context.presets = raw.context.presets ?? {};
    raw.context.presets[name] = JSON.parse(JSON.stringify(preset));
    brain.vault.write('system/settings.yaml', yamlStringify(raw));
    brain.context.settings = brain.vault.settings();
    return { saved: name, preset: brain.context.presets()[name] };
  });
  on('GET', '/api/context/categories', () => CATEGORIES);
  // ---- Retrieval API v1 (stable shapes; also used by MCP in Milestone 6) ----
  on('GET', '/api/retrieve/memories', async (q) => brain.search.search(q.get('q') ?? '', { ...searchOpts(q), kinds: ['neuron'] }));
  on('GET', '/api/retrieve/documents', async (q) => brain.search.search(q.get('q') ?? '', { ...searchOpts(q), kinds: q.get('kinds')?.split(',') ?? ['manual', 'note', 'project', 'handoff'] }));
  on('GET', '/api/retrieve/semantic', async (q) => brain.search.search(q.get('q') ?? '', { ...searchOpts(q), mode: 'semantic' }));
  on('GET', '/api/retrieve/manual-sections', async (q) => brain.search.search(q.get('q') ?? '', { ...searchOpts(q), kinds: ['manual'] }));
  on('POST', '/api/retrieve/context', async (_q, b) => brain.context.build(ctxReq(b)));
  on('POST', '/api/retrieve/project', async (_q, b) => brain.context.build(ctxReq({ preset: 'engineering', ...b, task: b.task || `current state and next steps of ${b.project}` })));
  on('POST', '/api/retrieve/task', async (_q, b) => brain.context.build(ctxReq({ preset: 'balanced', ...b })));
  on('POST', '/api/retrieve/person', async (_q, b) => brain.context.build(ctxReq({ preset: 'balanced', ...b, task: b.task || `who is ${b.person} and how they relate to my work`, excludeCategories: ['manuals'] })));
  on('POST', '/api/retrieve/expand', (_q, b) => brain.context.expand(String(b.ref ?? ''), { surrounding: num(b.surrounding) }));
  // ---- Embeddings / semantic search ----
  on('GET', '/api/embeddings', async () => ({ config: brain.device.embedding ?? { provider: 'none' }, coverage: brain.embeddings?.coverage() ?? null, job: brain.embedJob?.progress ?? null,
    runtime: await discoverModels(brain.device.embedding?.endpoint), profiles: MODEL_PROFILES, cache: brain.search.cacheStats }));
  on('POST', '/api/embeddings/config', (_q, b) => { const m = String(b.model ?? 'none'); if (m !== 'none' && !/^[\w.:-]{1,80}$/.test(m)) throw new BrainError('VALIDATION', 'bad model name'); brain.setEmbedding(m === 'none' ? { provider: 'none' } : { provider: 'ollama', model: m }); return { config: brain.device.embedding }; });
  on('POST', '/api/embeddings/sync', () => brain.startEmbedding());
  on('POST', '/api/embeddings/cancel', () => { brain.embedJob?.controller.abort(); return { cancelled: !!brain.embedJob }; });
  on('POST', '/api/embeddings/prune', () => ({ removed: brain.embeddings?.prune() ?? 0 }));
  on('GET', '/api/ui-state', () => loadUiState(brain.vault.meta.vault_id));
  on('PUT', '/api/ui-state', (_q, b) => saveUiState(brain.vault.meta.vault_id, b));
  on('GET', '/api/presets', () => brain.context.presets());
  on('GET', '/api/neurons', (q) => brain.neurons.list({ type: q.get('type') || undefined, project: q.get('project') || undefined, status: q.get('status') || undefined, limit: Number(q.get('limit') ?? 100) }));
  on('POST', '/api/neurons', (_q, b) => brain.neurons.create(b, USER));
  // Facts used by the onboarding checklist: real counts, so progress reflects what exists and not which pages were opened.
  on('GET', '/api/onboarding', () => {
    const n = (types: string, where = "status = 'active'") => (brain.db.prepare(`SELECT COUNT(*) c FROM neurons WHERE type IN (${types}) AND ${where}`).get() as any).c as number;
    return { memories: (brain.db.prepare(`SELECT COUNT(*) c FROM neurons WHERE type NOT IN ('goal','milestone','person','health','learning','research') AND status = 'active'`).get() as any).c, projects: brain.projects.list().length,
      goals: n("'goal'"), people: n("'person'"), health: n("'health'"), learning: n("'learning'"), ai_providers: listProviders().providers.filter((p) => p.enabled).length, inbox: brain.inbox.list().length };
  });
  // MCP agents: honest connection state, install/disconnect (writes the client's own config with a backup, only on explicit request), real tests, revoke.
  on('GET', '/api/mcp/agents', () => ({ clients: listClients(brain) }));
  on('GET', '/api/mcp/agents/([a-z-]+)', (_q, _b, m) => ({ ...clientStatus(brain, m[1]), history: mcpHistory(brain, m[1]) }));
  on('POST', '/api/mcp/agents/([a-z-]+)/install', (_q, b, m) => { if (b?.confirm !== true) throw new BrainError('VALIDATION', 'Installing changes the client\'s configuration file; confirm: true is required'); return mcpInstall(brain, m[1]); });
  on('POST', '/api/mcp/agents/([a-z-]+)/uninstall', (_q, _b, m) => mcpUninstall(brain, m[1]));
  on('POST', '/api/mcp/agents/([a-z-]+)/test', (_q, _b, m) => mcpTest(brain, m[1]));
  on('POST', '/api/mcp/agents/([a-z-]+)/revoke', (_q, _b, m) => mcpSetAccess(brain, m[1], false));
  on('POST', '/api/mcp/agents/([a-z-]+)/restore', (_q, _b, m) => mcpSetAccess(brain, m[1], true));
  // AI providers and assistant (src/ai). API keys are write-only: no endpoint ever returns one.
  const aiRuns = new Map<string, AbortController>();
  const runAi = async <T,>(id: unknown, f: (signal: AbortSignal) => Promise<T>): Promise<T> => { const ctl = new AbortController(), rid = typeof id === 'string' ? id : ''; if (rid) aiRuns.set(rid, ctl); try { return await f(ctl.signal); } finally { if (rid) aiRuns.delete(rid); } };
  on('GET', '/api/ai/providers', () => listProviders());
  on('POST', '/api/ai/providers', (_q, b) => saveProvider(b ?? {}));
  on('DELETE', '/api/ai/providers/(prov_[a-z0-9]+)', (_q, _b, m) => { removeProvider(m[1]); return { ok: true }; });
  on('POST', '/api/ai/providers/(prov_[a-z0-9]+)/test', async (_q, b, m) => testProvider(getProvider(m[1], undefined, true), { chat: b?.chat === true }));
  on('GET', '/api/ai/providers/(prov_[a-z0-9]+)/models', async (_q, _b, m) => ({ models: await listModels(getProvider(m[1], undefined, true)) }));
  on('POST', '/api/ai/providers/(prov_[a-z0-9]+)/disconnect', (_q, _b, m) => disconnectProvider(m[1]));
  on('GET', '/api/ai/providers/(prov_[a-z0-9]+)/identity', async (_q, _b, m) => ({ identity: await providerIdentity(getProvider(m[1], undefined, true)) }));
  on('POST', '/api/ai/detect', async (_q, b) => ({ servers: await detectLocal(Array.isArray(b?.endpoints) ? b.endpoints.map(String) : []) }));
  on('PUT', '/api/ai/defaults', (_q, b) => setDefaults(b ?? {}));
  on('POST', '/api/ai/ask', (_q, b) => runAi(b?.request_id, (signal) => aiAsk(brain, { ...b, signal })));
  on('POST', '/api/ai/propose', (_q, b) => runAi(b?.request_id, (signal) => proposeFromText(brain, { ...b, signal })));
  on('POST', '/api/ai/cancel', (_q, b) => { const c = aiRuns.get(String(b?.request_id ?? '')); c?.abort(); return { cancelled: !!c }; });
  // Personal records (goals, milestones, people, health, learning, research): see src/records/records.ts.
  const kindOk = (k: string): Kind => { if (!(KINDS as readonly string[]).includes(k)) throw new BrainError('VALIDATION', `kind must be one of ${KINDS.join(', ')}`); return k as Kind; };
  on('GET', '/api/records', (q) => listRecords(brain, kindOk(q.get('kind') ?? ''), { status: q.get('status') || undefined, q: q.get('q') || undefined, project: q.get('project') || undefined }));
  on('POST', '/api/records', (_q, b) => createRecord(brain, kindOk(String(b?.kind ?? '')), b ?? {}, USER));
  on('GET', '/api/record/([\\w]+)', (_q, _b, m) => recordDetail(brain, m[1]));
  on('PATCH', '/api/record/([\\w]+)', (_q, b, m) => updateRecord(brain, m[1], b?.patch ?? {}, b?.expected_updated, USER));
  on('POST', '/api/record/([\\w]+)/log', (_q, b, m) => addLog(brain, m[1], String(b?.section ?? 'Notes'), String(b?.text ?? ''), USER));
  on('POST', '/api/record/([\\w]+)/done', (_q, b, m) => setDone(brain, m[1], b?.done !== false, USER));
  on('DELETE', '/api/record/([\\w]+)', (_q, _b, m) => archiveRecord(brain, m[1]));
  // Quick capture: preserve an idea in as few steps as possible. Everything lands in the Memory Inbox for review,
  // except a task assigned to a project, which goes straight onto that project's task list.
  on('POST', '/api/import/preview', (_q, b) => previewImport(brain, b?.files));
  on('POST', '/api/import/commit', (_q, b) => commitImport(brain, b?.files, { skipDuplicates: b?.skipDuplicates !== false }));
  on('POST', '/api/capture', (_q, b) => {
    const KINDS: Record<string, string> = { note: 'observation', idea: 'idea', task: 'task', link: 'resource', research: 'concept' };
    const kind = String(b?.kind ?? 'note'), text = String(b?.text ?? '').trim();
    if (!(kind in KINDS)) throw new BrainError('VALIDATION', `kind must be one of ${Object.keys(KINDS).join(', ')}`);
    if (!text) throw new BrainError('VALIDATION', 'Nothing to capture: text is empty');
    if (text.length > 20000) throw new BrainError('VALIDATION', 'Capture is too long (20,000 characters max)');
    const url = b?.url ? String(b.url).trim() : '';
    if (url && !/^https?:\/\/\S+$/i.test(url)) throw new BrainError('VALIDATION', 'Link must start with http:// or https://');
    if (kind === 'link' && !url) throw new BrainError('VALIDATION', 'A link capture needs a URL');
    const project = b?.project ? String(b.project) : undefined;
    if (project && !brain.projects.list().some((p: any) => p.slug === project)) throw new BrainError('NOT_FOUND', `No project ${project}`);
    const tags = (Array.isArray(b?.tags) ? b.tags : []).map((t: unknown) => String(t).trim().replace(/^#/, '')).filter(Boolean).slice(0, 20);
    const first = text.split('\n').find((l) => l.trim()) ?? text;
    const title = String(b?.title ?? '').trim() || first.replace(/^#+\s*/, '').slice(0, 80);
    if (kind === 'task' && project && !text.includes('\n')) {
      brain.projects.updateTask(project, { add: text }, 'user');
      return { captured: 'task', project, destination: `projects/${project}/TASKS.md` };
    }
    const content = url ? `${text}\n\nSource: ${url}` : text;
    const p = brain.inbox.propose({ kind: 'neuron', title, reason: 'Quick capture', neuron: { type: KINDS[kind], title, content, tags, ...(project ? { project } : {}), ...(url ? { source: url } : { source: 'quick capture' }) } as any }, { by: 'user', via: 'quick capture' });
    return { captured: kind, proposal: p.id, destination: 'inbox' };
  });
  on('GET', '/api/neuron/([\\w]+)', (_q, _b, m) => {
    const edges = brain.graph.edgesOf(m[1]);
    const ids = [...new Set(edges.map((e: any) => (e.src === m[1] ? (e.dst_ref ?? e.dst) : e.src)))];
    const titles = Object.fromEntries(ids.map((i) => [i, (brain.db.prepare('SELECT title FROM neurons WHERE id = ?').get(i) as any)?.title]).filter(([, t]) => t));
    const kinds = Object.fromEntries(ids.map((i) => [i, brain.db.prepare('SELECT type, project, status FROM neurons WHERE id = ?').get(i)]).filter(([, k]) => k));
    return { ...brain.neurons.get(m[1]), edges, titles, kinds, history: brain.neurons.history(m[1]) };
  });
  on('PATCH', '/api/neuron/([\\w]+)', (_q, b, m) => brain.neurons.update(m[1], b.patch ?? {}, USER, b.expected_updated));
  on('DELETE', '/api/neuron/([\\w]+)', (_q, _b, m) => ({ archived_to: brain.neurons.archive(m[1]) }));
  on('GET', '/api/neuron/([\\w]+)/version/([\\w-]+)', (_q, _b, m) => ({ text: brain.neurons.readVersion(m[1], m[2]) }));
  on('POST', '/api/link', (_q, b) => brain.neurons.link(b.src, b.rel, b.dst, USER, b.status ?? 'confirmed', b.note));
  on('POST', '/api/unlink', (_q, b) => brain.neurons.unlink(b.src, b.rel, b.dst, USER));
  on('GET', '/api/graph', (q) => brain.graph.neighborhood(q.get('ref') ?? '', Math.min(Number(q.get('depth') ?? 1), 3), Math.min(Number(q.get('limit') ?? 80), 200), { includeProposed: true }));
  // ---- Graph (Milestone 3) ----
  const lim = (q: URLSearchParams) => ({ nodes: Number(q.get('limit') ?? 300), edges: Number(q.get('edges') ?? 3000) });
  const flt = (q: URLSearchParams) => parseFilter(q.get('filter') ?? undefined);
  on('GET', '/api/graph/overview', (q) => brain.gq.overview(flt(q), lim(q)));
  on('GET', '/api/graph/neighborhood', (q) => brain.gq.neighborhood(q.get('ref') ?? '', Number(q.get('depth') ?? 1), flt(q), lim(q)));
  on('GET', '/api/graph/scope', (q) => brain.gq.scoped((q.get('kind') ?? '') as any, q.get('value') ?? '', flt(q), lim(q)));
  on('GET', '/api/graph/search', async (q) => {
    const text = q.get('q') ?? '';
    const suggestions = brain.gq.suggest(text, 8);
    const r = text.trim() ? await brain.search.search(text, { limit: 20, includeProposed: true }) : { hits: [] as any[], semantic: 'disabled' };
    const refs = r.hits.map((h: any) => (h.ref.startsWith('doc:') ? `doc:${h.path}` : h.ref));
    const nodes = brain.gq.nodes([...new Set(refs)], { statuses: ['active', 'proposed', 'superseded'] });
    const results = r.hits.map((h: any) => { const id = h.ref.startsWith('doc:') ? `doc:${h.path}` : h.ref; const n = nodes.get(id); return n ? { ...n, score: h.score, snippet: h.snippet, why: h.why, section: h.heading } : null; }).filter(Boolean);
    const seen = new Set<string>();
    return { suggestions, results: results.filter((x: any) => !seen.has(x.id) && seen.add(x.id)), semantic: r.semantic };
  });
  on('GET', '/api/graph/node', (q) => nodeDetail(brain, q.get('ref') ?? ''));
  on('GET', '/api/graph/facets', () => brain.gq.facets());
  on('GET', '/api/graph/discovery', (q) => discover(brain.db, brain.gq, { project: q.get('project') || undefined, limit: Number(q.get('limit') ?? 12) }));
  on('GET', '/api/graph/timeline', (q) => timeline(brain.db, { since: q.get('since') || undefined, until: q.get('until') || undefined, project: q.get('project') || undefined,
    kinds: (q.get('kinds') || undefined)?.split(',') as EventKind[] | undefined, limit: Number(q.get('limit') ?? 300), bucket: (q.get('bucket') as any) || 'week' }));
  on('POST', '/api/graph/edge', (_q, b) => { brain.neurons.link(b.src, b.rel, b.dst, USER, b.status === 'proposed' ? 'proposed' : 'confirmed', b.note || undefined); return { ok: true, id: `${b.src}|${b.rel}|${b.dst}` }; });
  on('DELETE', '/api/graph/edge', (_q, b) => { brain.neurons.unlink(b.src, b.rel, b.dst, USER); return { ok: true }; });
  on('PATCH', '/api/graph/edge', (_q, b) => {
    // Change relation type and/or confirm a proposed relationship. Stored on the source neuron's frontmatter.
    const n = brain.neurons.get(b.src);
    const links = [...(n.links ?? [])];
    const i = links.findIndex((l) => l.rel === b.rel && l.to === b.dst);
    if (i < 0) throw new BrainError('NOT_FOUND', 'Relationship not found in source neuron (only frontmatter relationships are editable)');
    if (b.newRel) validateRel(b.newRel);
    links[i] = { ...links[i], rel: b.newRel ?? links[i].rel, status: b.status ?? links[i].status, note: b.note ?? links[i].note };
    brain.neurons.update(b.src, { links }, USER);
    return { ok: true, id: `${b.src}|${links[i].rel}|${b.dst}` };
  });
  on('GET', '/api/graph/state', () => loadGraphState(brain.vault.meta.vault_id));
  on('PUT', '/api/graph/state', (_q, b) => saveGraphState(brain.vault.meta.vault_id, b));
  on('DELETE', '/api/graph/state', (q) => resetGraphState(brain.vault.meta.vault_id, q.get('presets') !== 'drop'));
  on('GET', '/api/sessions', (q) => ({ sessions: brain.sessions.list({ project: q.get('project') || undefined, status: q.get('status') || undefined, limit: Number(q.get('limit') ?? 100) }),
    interrupted: interruptedSessions(brain, Number(q.get('hours') ?? 6)).map((s) => s.id) }));
  on('GET', '/api/session/(s_[a-z0-9]+)', (_q, _b, m) => brain.sessions.get(m[1]));
  // A person can start a session and save checkpoints, exactly like an agent does over MCP (attributed to "user").
  on('POST', '/api/sessions', (_q, b) => brain.sessions.start(String(b?.project ?? ''), { objective: String(b?.objective ?? ''), agent: 'user', state: b?.state ? String(b.state) : undefined }));
  on('POST', '/api/session/(s_[a-z0-9]+)/checkpoint', (_q, b, m) => brain.sessions.update(m[1], { entries: Array.isArray(b?.entries) ? b.entries : undefined, state: b?.state === undefined ? undefined : String(b.state) }, 'user'));
  on('POST', '/api/session/(s_[a-z0-9]+)/recover', (_q, _b, m) => brain.sessions.recover(m[1], 'user'));
  on('POST', '/api/session/(s_[a-z0-9]+)/end', (_q, b, m) => {
    const r = brain.sessions.handoff(m[1], { summary: b.summary || undefined }, 'user');
    // Optional, user-enabled automatic capture: propose memories from the ended session (never stores them directly; local provider or explicit cloud consent only).
    const cfg = listProviders();
    let auto = 'off';
    if (cfg.auto?.sessions && cfg.default) { auto = 'started'; proposeFromText(brain, { session: m[1], kind: 'memories' }).then((x) => brain.audit.log({ actor: 'automation', action: 'ai.auto-extract', target: m[1], outcome: 'proposed', detail: `${x.proposals.length} proposal(s) via ${x.provider}` })).catch((e) => brain.audit.log({ actor: 'automation', action: 'ai.auto-extract', target: m[1], outcome: 'error', detail: e.message })); }
    return { ...(r as object), auto_extract: auto };
  });
  on('GET', '/api/archived', () => brain.neurons.listArchived());
  on('POST', '/api/restore', (_q, b) => brain.neurons.restore(String(b.path ?? '')));
  on('GET', '/api/graph/seeds', (q) => {
    const type = q.get('type'), project = q.get('project');
    return brain.db.prepare(`SELECT n.id, n.title, n.type, n.project, (SELECT COUNT(*) FROM edges e WHERE e.src = n.id OR e.dst_ref = n.id) AS degree FROM neurons n
      WHERE n.status = 'active' ${type ? 'AND n.type = ?' : ''} ${project ? 'AND n.project = ?' : ''} ORDER BY degree DESC, importance DESC LIMIT 40`).all(...[type, project].filter(Boolean) as string[]);
  });
  on('GET', '/api/files', (q) => brain.vault.listFiles(q.get('dir') ?? ''));
  on('GET', '/api/file', (q) => { const p = q.get('path') ?? ''; return { path: p, text: brain.vault.read(p) }; });
  on('PUT', '/api/file', (_q, b) => {
    if (!EDITABLE.test(b.path ?? '')) throw err('VALIDATION', 'Only Markdown/text files can be edited');
    if (/^system\//.test(b.path)) throw err('PERMISSION_DENIED', 'system/ files are edited via settings');
    if (b.create && brain.vault.exists(b.path)) throw err('EXISTS', `${b.path} already exists; choose another name`);
    if (b.expected !== undefined && brain.vault.exists(b.path) && brain.vault.read(b.path) !== b.expected) throw err('CONFLICT', 'File changed on disk since it was opened');
    brain.vault.write(b.path, String(b.text ?? ''));
    brain.indexer.indexPath(b.path);
    return { saved: b.path };
  });
  on('POST', '/api/file/move', (_q, b) => { brain.vault.move(b.from, b.to); brain.indexer.scan(); return { moved: b.to }; });
  on('POST', '/api/file/archive', (_q, b) => { const t = brain.vault.softDelete(b.path); brain.indexer.scan(); return { archived_to: t }; });
  on('GET', '/api/projects', () => brain.projects.list());
  on('POST', '/api/projects', (_q, b) => brain.projects.create(b));
  // All tasks across projects (read from each project's TASKS.md): the data behind the Tasks screen.
  on('GET', '/api/tasks', () => brain.projects.list().map((p: any) => ({ project: p.slug, name: p.name, status: p.status, tasks: brain.projects.tasks(p.slug) })).filter((p: any) => p.tasks.length || p.status === 'active'));
  on('GET', '/api/project/([a-z0-9-]+)', (_q, _b, m) => ({ ...brain.projects.status(m[1]), tasks: brain.projects.tasks(m[1]),
    manuals: brain.db.prepare(`SELECT DISTINCT path, title FROM docs WHERE project = ? AND kind = 'manual'`).all(m[1]),
    docs: ['ARCHITECTURE.md', 'ROADMAP.md', 'DECISIONS.md', 'HISTORY.md'].map((f) => ({ file: f, text: brain.vault.exists(`projects/${m[1]}/${f}`) ? parseFrontmatter(brain.vault.read(`projects/${m[1]}/${f}`)).body : '' })) }));
  on('POST', '/api/project/([a-z0-9-]+)/status', (_q, b, m) => { brain.projects.setStatus(m[1], b.state, b.next, 'user'); return { ok: true }; });
  on('POST', '/api/project/([a-z0-9-]+)/task', (_q, b, m) => brain.projects.updateTask(m[1], b, 'user'));
  on('POST', '/api/project/([a-z0-9-]+)/handoff', (_q, b, m) => createHandoff(brain, { ...b, project: m[1], agent: 'user' }));
  on('GET', '/api/project/([a-z0-9-]+)/resume', (q, _b, m) => resume(brain, m[1], { task: q.get('task') || undefined }));
  on('POST', '/api/project/([a-z0-9-]+)/manual', (_q, b, m) => generateManuals(brain, m[1], Array.isArray(b.generators) ? b.generators.filter((g: string) => (GENERATORS as readonly string[]).includes(g)) : [...GENERATORS], { reanalyze: !!b.reanalyze }));
  on('POST', '/api/projects/import', (_q, b) => importRepo(brain, String(b.path ?? ''), { slug: b.slug || undefined, name: b.name || undefined, manuals: b.manuals !== false }));
  on('POST', '/api/project/([a-z0-9-]+)/reindex', (_q, _b, m) => reindexProject(brain, m[1]));
  on('POST', '/api/project/([a-z0-9-]+)/remove', (_q, b, m) => { if (b.confirm !== m[1]) throw new BrainError('VALIDATION', 'Type the project slug to confirm removal'); return removeProject(brain, m[1]); });
  on('GET', '/api/project/([a-z0-9-]+)/code', (q, _b, m) => codeSummary(brain, m[1], q.get('q') || undefined));
  on('GET', '/api/people', () => brain.db.prepare(`SELECT id, title, content, entity, updated FROM neurons WHERE type = 'person' AND status = 'active' ORDER BY title`).all()
    .map((p: any) => ({ ...p, links: brain.graph.edgesOf(p.id).length })));
  on('GET', '/api/goals', () => brain.db.prepare(`SELECT id, title, content, status, project, importance, updated, valid_to FROM neurons WHERE type IN ('goal','milestone') ORDER BY status, importance DESC`).all());
  on('GET', '/api/manuals', () => ({ manuals: brain.db.prepare(`SELECT path, title, project, updated, COUNT(*) AS sections FROM docs WHERE kind = 'manual' GROUP BY path ORDER BY path`).all(), freshness: manualFreshness(brain) }));
  on('GET', '/api/inbox', () => brain.inbox.list());
  on('POST', '/api/inbox/(p_[a-z0-9]+)/approve', (_q, b, m) => brain.inbox.approve(m[1], b.edits ?? {}, USER));
  on('POST', '/api/inbox/(p_[a-z0-9]+)/reject', (_q, b, m) => { brain.inbox.reject(m[1], b.reason); return { ok: true }; });
  on('POST', '/api/inbox/process', (_q, b) => brain.inbox.processRawSmart({ llm: b?.llm ? deviceConfig().extractor : undefined }));
  on('POST', '/api/inbox/suggest', async () => { const { suggestLinks, suggestSupersessions } = await import('../memory/suggest.ts'); return { links: suggestLinks(brain), contradictions: suggestSupersessions(brain), merges: brain.inbox.suggestConsolidation() }; });
  on('GET', '/api/doctor', async () => (await import('../health/doctor.ts')).doctor(brain));
  on('GET', '/api/extractor', () => ({ extractor: deviceConfig().extractor ?? { provider: 'none' } }));
  on('POST', '/api/inbox/consolidate', () => ({ proposals: brain.inbox.suggestConsolidation() }));
  on('GET', '/api/health', () => healthReport(brain));
  on('GET', '/api/sync', () => syncStatus(brain));
  on('GET', '/api/sync/diff', (q) => { const c = findConflicts(brain).find((x) => x.conflict === q.get('path')); if (!c) throw err('NOT_FOUND', 'No such conflict'); const o = c.original ?? c.paths![0]; return { original: o, diff: lineDiff(brain.vault.read(o), brain.vault.read(c.conflict)) }; });
  on('POST', '/api/sync/resolve', (_q, b) => { const c = findConflicts(brain).find((x) => x.conflict === b.path); return resolveConflict(brain, b.path, b.how as Resolution, c?.original ?? c?.paths?.[0]); });
  on('GET', '/api/audit', (q) => brain.audit.recent(Number(q.get('limit') ?? 100)));
  on('GET', '/api/mcp', () => {
    const recent = brain.audit.recent(300).filter((e) => e.action.startsWith('mcp.'));
    const clients = [...new Set(recent.map((e) => e.actor))].map((actor) => ({ agent: actor, last_seen: recent.find((e) => e.actor === actor)?.at, calls: recent.filter((e) => e.actor === actor).length }));
    const write = new Set(['memory_save', 'memory_observe', 'memory_update', 'memory_link', 'memory_propose', 'project_handoff', 'project_update', 'task_update', 'manual_propose_update',
      'memory_archive', 'memory_create', 'memory_unlink', 'memory_consolidate', 'project_update_status', 'session_start', 'session_update', 'session_handoff']);
    const port = (server.address() as any)?.port;
    return { tools: TOOL_NAMES.map((t) => ({ name: t, kind: t === 'memory_archive' || t === 'memory_unlink' ? 'destructive' : write.has(t) ? 'write' : 'read' })),
      transports: { stdio: { entry: mcpConfigs(brain.vault.root).entry, note: 'launched by each client; works without the app running' }, http: { url: `http://127.0.0.1:${port}/mcp`, enabled: deviceConfig().mcp?.http_enabled !== false } },
      configs: mcpConfigs(brain.vault.root, { httpUrl: `http://127.0.0.1:${port}/mcp` }), clients, recent: recent.slice(0, 40),
      permissions: brain.vault.read('system/permissions.yaml'), note: 'Clients appear here only after they have actually called a tool.',
      known_clients: KNOWN_CLIENTS, policy: (() => { const f: any = (() => { try { return yamlParse(brain.vault.read('system/permissions.yaml')) ?? {}; } catch { return {}; } })(); const names = Object.keys(f.agents ?? {}); return { default: loadCapability(brain.vault.root, '\u0000'), agents: Object.fromEntries(names.map((n) => [n, loadCapability(brain.vault.root, n)])) }; })() };
  });
  on('POST', '/api/mcp/http', (_q, b) => { const cfg = deviceConfig(); cfg.mcp = { ...(cfg.mcp ?? {}), http_enabled: !!b.enabled }; saveDeviceConfig(cfg); brain.audit.log({ actor: 'user', action: 'mcp.http.' + (b.enabled ? 'enable' : 'disable'), outcome: 'ok' }); return { enabled: !!b.enabled }; });
  on('GET', '/api/mcp/token', () => ({ token: mcpToken() }));
  on('PUT', '/api/permissions', (_q, b) => { brain.vault.write('system/permissions.yaml', String(b.text)); brain.audit.log({ actor: 'user', action: 'permissions.update', outcome: 'ok' }); return { ok: true }; });
  on('GET', '/api/settings', () => ({ vault: brain.vault.settings(), device: brain.device, raw: brain.vault.read('system/settings.yaml') }));
  on('PUT', '/api/settings', (_q, b) => { brain.vault.write('system/settings.yaml', String(b.text)); return { ok: true, note: 'Restart the app to apply ranking/preset changes.' }; });
  on('POST', '/api/backup', () => backup(brain.vault, join(appHome(), 'backups')));
  on('POST', '/api/index/scan', () => brain.indexer.scan());

  const mcp = mcpHttpHandler(brain);
  const sync = opts.sync ?? new SyncService(brain);
  let base = '';
  const intel = () => import('../intelligence/intelligence.ts');
  const automations = new AutomationRunner(brain, () => base || undefined, { sync: () => sync.syncNow(), 'review.weekly': async () => { const r = await (await intel()).weeklyReview(brain); return { path: r.path, written: r.written, stats: r.stats }; } });
  on('GET', '/api/today', async () => (await intel()).today(brain));
  on('POST', '/api/review/weekly', async (_q, b) => { const r = await (await intel()).weeklyReview(brain, { date: b?.date ? new Date(b.date) : undefined }); return { path: r.path, written: r.written, edited: r.edited ?? false, stats: r.stats }; });
  on('GET', '/api/automations', () => ({ ...loadAutomations(brain), plugins: listPlugins(), history: automations.history, actions: ACTIONS, events: EVENTS }));
  on('POST', '/api/automations/run', async (_q, b) => automations.runAction(String(b.action ?? ''), { type: 'manual' }, b.name));
  on('GET', '/api/keys', () => listKeys());
  on('POST', '/api/keys', (_q, b) => createKey(String(b.name ?? ''), { write: b.write, projects: b.projects, read_projects: b.read_projects, sensitive: !!b.sensitive, days: b.days ? Number(b.days) : undefined }));
  on('POST', '/api/keys/(key_[a-f0-9]+)/revoke', (_q, _b, m) => ({ revoked: revokeKey(m[1]) }));
  // ---- Encrypted device sync (Milestone 8) ----
  on('GET', '/api/sync/devices', () => ({ ...sync.status() }));
  on('POST', '/api/sync/setup', async (_q, b) => { const r = await setupSync(brain, String(b.relay ?? ''), { deviceType: b.type, relayToken: b.relay_token || undefined }); sync.start(); return { recovery_key: r.recoveryKey, device: r.device.device_id, note: 'Store the recovery key offline now. It is shown only once.' }; });
  on('POST', '/api/sync/now', async () => ({ report: await sync.syncNow(), status: sync.status() }));
  on('POST', '/api/sync/relay', (_q, b) => { const u = new URL(String(b.relay)); sync.engine.setMeta('relay', u.toString().replace(/\/$/, '')); return { relay: sync.engine.meta('relay') }; });
  on('POST', '/api/sync/pair', async () => { const p = await startPairing(brain); return { ...p, qr_svg: await QRCode.toString(p.payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) }; });
  on('GET', '/api/sync/pair/([\\w-]+)', (_q, _b, m) => checkPairing(brain, m[1]));
  on('POST', '/api/sync/pair/([\\w-]+)/approve', (_q, b, m) => approvePairing(brain, m[1], String(b.sas ?? '')));
  on('POST', '/api/sync/devices/(dev_[a-z0-9]+)/revoke', (_q, _b, m) => revokeDevice(brain, m[1]));
  on('POST', '/api/sync/devices/(dev_[a-z0-9]+)/rename', (_q, b, m) => { new DeviceRegistry(brain).rename(m[1], String(b.name ?? '')); return { ok: true }; });
  const hits = new Map<number, number>();
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, body: unknown, type = 'application/json') => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'" });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const hostHdr = (req.headers.host ?? '').replace(/:\d+$/, '');
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostHdr)) return send(421, { error: 'BAD_HOST' });
      const origin = req.headers.origin;
      // Browser extensions may call the scoped-key integration API (/v1) cross-origin; nothing else, and never /api.
      const extOrigin = !!origin && /^(chrome|moz|safari-web)-extension:\/\/[\w.-]+$/.test(origin) && (req.url ?? '').startsWith('/v1/');
      if (origin && !extOrigin && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(origin)) return send(403, { error: 'BAD_ORIGIN' });
      if (extOrigin) {
        res.setHeader('access-control-allow-origin', origin!); res.setHeader('vary', 'origin');
        res.setHeader('access-control-allow-headers', 'authorization, content-type'); res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
        if (req.method === 'OPTIONS') { res.writeHead(204); return void res.end(); }
      }
      const sec = Math.floor(Date.now() / 1000);
      hits.set(sec, (hits.get(sec) ?? 0) + 1);
      if (hits.size > 5) for (const k of hits.keys()) if (k < sec - 2) hits.delete(k);
      if ((hits.get(sec) ?? 0) > 200) return send(429, { error: 'RATE_LIMITED' });
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/mcp') return await mcp(req, res); // MCP Streamable HTTP (own token)
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return send(200, ui, 'text/html; charset=utf-8');
      const asset = /^\/ui\/([a-z0-9-]+\.(js|css))$/.exec(url.pathname);
      if (req.method === 'GET' && asset) {
        try { return send(200, readFileSync(fileURLToPath(new URL(`../ui/${asset[1]}`, import.meta.url)), 'utf8'), asset[2] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8'); }
        catch { return send(404, { error: 'NOT_FOUND' }); }
      }
      const isV1 = url.pathname.startsWith('/v1/');
      if (!url.pathname.startsWith('/api/') && !isV1) return send(404, { error: 'NOT_FOUND' });
      const auth = req.headers.authorization?.replace(/^Bearer\s+/i, '');
      // /v1 = integration API: scoped keys only (never the UI's full-access token). /api = the app's own UI.
      const key = isV1 ? findKey(auth) : null;
      if (isV1 ? !key : !tokenOk(auth, token)) return send(401, { error: 'UNAUTHORIZED' });
      let body: any = {};
      if (req.method !== 'GET') {
        const chunks: Buffer[] = []; let size = 0;
        for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(413, { error: 'BODY_TOO_LARGE' }); chunks.push(c); }
        if (size) { if (!/json/.test(req.headers['content-type'] ?? '')) return send(415, { error: 'JSON_REQUIRED' }); body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      }
      if (key) {
        if (req.method === 'GET' && url.pathname === '/v1/whoami') return send(200, { agent: key.agent, name: key.name, capability: key.capability, expires: key.expires ?? null });
        if (req.method === 'GET' && url.pathname === '/v1/tools') return send(200, { tools: (await (await toolClient(brain, key)).listTools()).tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema, read_only: t.annotations?.readOnlyHint ?? false })) });
        const tm = /^\/v1\/tools\/([a-z_]+)$/.exec(url.pathname);
        if (req.method === 'POST' && tm) {
          const known = (await (await toolClient(brain, key)).listTools()).tools.some((t) => t.name === tm[1]);
          if (!known) return send(404, { error: 'UNKNOWN_TOOL', message: `No tool ${tm[1]} (GET /v1/tools)` });
          return send(200, { result: await callTool(brain, key, tm[1], body) });
        }
        return send(404, { error: 'NOT_FOUND' });
      }
      for (const [m, re, h] of routes) {
        if (m !== req.method) continue;
        const match = url.pathname.match(re);
        if (match) return send(200, await h(url.searchParams, body, match));
      }
      send(404, { error: 'NOT_FOUND' });
    } catch (e) {
      const be = e instanceof BrainError ? e : null;
      const code = be ? ({ NOT_FOUND: 404, PERMISSION_DENIED: 403, UNKNOWN_TOOL: 404, TOOL_ERROR: 400, CONFLICT: 409, VALIDATION: 400, PATH_TRAVERSAL: 400, INVALID_PATH: 400, EXISTS: 409, TARGET_EXISTS: 409, AI_CONSENT: 403, AI_AUTH: 502, AI_UNREACHABLE: 502, AI_ERROR: 502, AI_RATE_LIMIT: 429, AI_TIMEOUT: 504, AI_BAD_OUTPUT: 502 } as Record<string, number>)[be.code] ?? 400 : e instanceof SyntaxError ? 400 : 500;
      send(code, { error: be?.code ?? (code === 400 ? 'BAD_REQUEST' : 'INTERNAL'), message: (e as Error).message });
    }
  });
  await new Promise<void>((r, j) => { server.once('error', j); server.listen(opts.port ?? 7878, host, () => r()); });
  const port = (server.address() as any).port;
  const url = `http://127.0.0.1:${port}/#token=${token}`;
  base = `http://127.0.0.1:${port}`;
  return { url, base, server, token, sync, automations, close: () => new Promise((r) => { sync.stop(); automations.stop(); server.close(() => r()); }) };
}
