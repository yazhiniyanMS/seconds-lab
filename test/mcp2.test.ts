import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { freshBrain, seed, USER } from './helpers.ts';
import { startMcpHttp, mcpToken } from '../src/mcp/http.ts';
import { Brain } from '../src/brain.ts';
import { TOOL_NAMES } from '../src/mcp/server.ts';

const ENTRY = fileURLToPath(new URL('../src/mcp/stdio.ts', import.meta.url));
const b0 = freshBrain('mcp2');
const ids = seed(b0);
const root = b0.vault.root;
b0.close();
writeFileSync(join(root, 'system/permissions.yaml'), `default: { read: true, include_sensitive: false, write: propose, delete: false, projects: ['*'] }\nagents:\n  coder: { write: direct, projects: [nexus] }\n`);
const open: Client[] = [];
after(async () => { for (const c of open) await c.close().catch(() => {}); });
async function stdio(agent: string) {
  const c = new Client({ name: agent, version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [ENTRY, '--vault', root], env: { ...process.env, BRAIN_AGENT: agent } as Record<string, string>, stderr: 'ignore' }));
  open.push(c);
  return async (name: string, args: any = {}) => {
    const r: any = await c.callTool({ name, arguments: args });
    const text = r.content[0].text;
    let body: any; try { body = JSON.parse(text); } catch { body = { message: text }; } // SDK schema-validation errors are plain text
    return { ...body, isError: !!r.isError };
  };
}
const A = { provider: 'anthropic', model: 'claude-test', origin: 'user_provided', evidence: ['conversation 2026-12-01'] };

test('all M6 tools are registered with schemas', async () => {
  const c = new Client({ name: 'lister', version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [ENTRY, '--vault', root], stderr: 'ignore' }));
  open.push(c);
  const tools = (await c.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
  assert.ok(tools.length >= 38);
  for (const t of tools) assert.equal(t.inputSchema.type, 'object', t.name);
});

test('attributed create; duplicate returns existing; conflict never overwrites and queues a resolution', async () => {
  const call = await stdio('coder');
  const r = await call('memory_create', { type: 'fact', title: 'Nexus uses Node 26', content: 'Runtime is Node 26.', project: 'nexus', attribution: A });
  assert.equal(r.saved, true);
  const b = Brain.open(root);
  const p = b.neurons.get(r.id).provenance[0];
  assert.deepEqual([p.agent, p.provider, p.model, p.origin, p.evidence?.[0]], ['coder', 'anthropic', 'claude-test', 'user_provided', 'conversation 2026-12-01']);
  b.close();
  const d = await call('memory_create', { type: 'fact', title: 'Nexus uses Node 26', content: 'Runtime is Node 26.', project: 'nexus', attribution: A });
  assert.equal(d.saved, false); assert.equal(d.duplicate_of[0].id, r.id);
  const cf = await call('memory_create', { type: 'fact', title: 'Nexus uses Node 26', content: 'Runtime is actually Node 24 LTS.', project: 'nexus', attribution: A });
  assert.equal(cf.conflict, true); assert.equal(cf.existing[0].id, r.id);
  const b2 = Brain.open(root);
  assert.equal(b2.neurons.get(r.id).status, 'active', 'existing kept');
  assert.equal(b2.neurons.get(r.id).content, 'Runtime is Node 26.', 'existing not overwritten');
  assert.equal(b2.neurons.get(cf.id).status, 'proposed');
  assert.ok(b2.neurons.get(cf.id).links!.some((l) => l.rel === 'contradicts' && l.to === r.id));
  const prop = b2.inbox.get(cf.proposal);
  assert.equal(prop.kind, 'supersede');
  b2.inbox.approve(cf.proposal);
  assert.equal(b2.neurons.get(r.id).status, 'superseded');
  assert.equal(b2.neurons.get(cf.id).status, 'active');
  b2.close();
});

test('speculative origins are stored unconfirmed even with direct permission', async () => {
  const call = await stdio('coder');
  const r = await call('memory_create', { type: 'fact', title: 'Adapter layer probably leaks sockets', content: 'Suspected from slow test teardown.', project: 'nexus', confidence: 0.9, attribution: { ...A, origin: 'inferred' } });
  const b = Brain.open(root);
  const n = b.neurons.get(r.id);
  assert.equal(n.status, 'proposed'); assert.ok(n.confidence <= 0.6);
  b.close();
});

test('sessions: start, update, handoff; another agent resumes from the handoff', async () => {
  const a = await stdio('coder');
  const s = await a('session_start', { project: 'nexus', objective: 'Fix SSE reconnect', provider: 'anthropic', model: 'claude-test' });
  assert.match(s.session_id, /^s_/);
  const u = await a('session_update', { session_id: s.session_id, state: 'Reproduced locally', entries: [
    { type: 'progress', text: 'Wrote failing test for reconnect' }, { type: 'decision', text: 'Use exponential backoff capped at 30s' },
    { type: 'failed_attempt', text: 'Fixed-interval retry overloaded the server' }, { type: 'blocker', text: 'Need staging credentials to test TLS' },
    { type: 'file', text: 'src/stream/reconnect.ts' }, { type: 'test', text: 'npm test: 41 pass, 1 fail (expected, TLS)' }, { type: 'next', text: 'Get staging credentials' }] });
  assert.equal(u.entries, 7);
  assert.equal((await a('session_update', { session_id: s.session_id, entries: [{ type: 'bogus', text: 'x' }] })).isError, true);
  const g = await a('session_get', { session_id: s.session_id });
  assert.equal(g.status, 'active'); assert.equal(g.entries[1].type, 'decision');
  const h = await a('session_handoff', { session_id: s.session_id, summary: 'Backoff implemented, TLS untested' });
  assert.match(h.handoff, /^projects\/nexus\/sessions\/.*\.md$/);
  assert.equal((await a('session_update', { session_id: s.session_id, entries: [{ type: 'note', text: 'late' }] })).isError, true, 'ended sessions are immutable');
  const b = await stdio('codex');
  const r = await b('project_resume', { project: 'nexus' });
  assert.match(r.latest_handoff.body, /exponential backoff capped at 30s/);
  assert.match(r.latest_handoff.body, /Fixed-interval retry overloaded the server/);
  assert.match(r.latest_handoff.body, /Need staging credentials/);
  assert.equal(r.latest_handoff.session_id, s.session_id);
  const l = await b('session_list', { project: 'nexus' });
  assert.equal(l.sessions[0].status, 'ended');
});

test('project tools: get, search, manual search/get, update status (queued for non-direct agents)', async () => {
  const call = await stdio('reader');
  const g = await call('project_get', { project: 'nexus' });
  assert.equal(g.meta.slug, 'nexus'); assert.ok(Array.isArray(g.manuals)); assert.ok(Array.isArray(g.sessions));
  const s = await call('project_search', { query: 'agent orchestration' });
  assert.equal(s.projects[0].slug, 'nexus');
  const b = Brain.open(root);
  b.vault.write('projects/nexus/manuals/runbook.md', '# Runbook\n\n## Restart\nRun `nexus restart` and wait for health checks.\n\n## Logs\nLogs are in /var/log/nexus.\n');
  b.close();
  const ms = await call('project_manual_search', { project: 'nexus', query: 'restart health checks' });
  assert.equal(ms.results[0].path, 'projects/nexus/manuals/runbook.md'); assert.ok(ms.results[0].lines);
  const toc = await call('project_manual_get', { project: 'nexus', manual: 'runbook.md' });
  assert.deepEqual(toc.toc.map((t: any) => t.anchor), ['restart', 'logs']);
  const sec = await call('project_manual_get', { project: 'nexus', manual: 'runbook.md', section: 'logs' });
  assert.match(sec.content, /var\/log/);
  assert.equal((await call('project_manual_get', { project: 'nexus', manual: '../garden/PROJECT.md' })).isError, true);
  const up = await call('project_update_status', { project: 'nexus', state: 'Investigating flaky test', attribution: A });
  assert.equal(up.queued_for_review, true);
});

test('related, timeline, retrieve respect privacy; unlink needs direct; consolidate is always a proposal', async () => {
  const b = Brain.open(root);
  b.neurons.link(ids.loop.id, 'depends_on', ids.provider.id, USER);
  b.neurons.link(ids.loop.id, 'related_to', ids.secret.id, USER);
  b.close();
  const r = await stdio('reader');
  const rel = await r('memory_related', { ref: ids.loop.id });
  assert.ok(rel.related.some((x: any) => x.ref === ids.provider.id && x.via[0].includes('depends_on')));
  assert.ok(!rel.related.some((x: any) => x.ref === ids.secret.id), 'sensitive neighbour hidden');
  const tl = await r('memory_timeline', { limit: 5 });
  assert.equal(tl.events.length, 5); assert.ok(tl.total > 5); assert.equal(tl.next_offset, 5);
  assert.ok(!tl.events.some((e: any) => e.ref === ids.secret.id));
  const got = await r('memory_retrieve', { refs: [ids.loop.id, ids.secret.id, 'n_missing00000000000000'] });
  assert.equal(got.items[0].title, ids.loop.title);
  assert.equal(got.items[1].error, 'PERMISSION_DENIED'); assert.equal(got.items[2].error, 'NOT_FOUND');
  assert.equal((await r('memory_unlink', { src: ids.loop.id, rel: 'depends_on', dst: ids.provider.id, reason: 'x' })).isError, true);
  const c = await stdio('coder');
  assert.equal((await c('memory_unlink', { src: ids.loop.id, rel: 'depends_on', dst: ids.provider.id, reason: 'obsolete' })).unlinked, true);
  const cons = await c('memory_consolidate', { ids: [ids.loop.id, ids.provider.id], title: 'Agent loop and adapters', content: 'Merged.', reason: 'overlap', attribution: { ...A, origin: 'generated' } });
  assert.equal(cons.queued_for_review, true);
});

test('validation: oversized and malformed input is rejected cleanly; concurrent calls succeed', async () => {
  const call = await stdio('reader');
  assert.equal((await call('memory_search', { query: 'x'.repeat(600) })).isError, true);
  assert.equal((await call('memory_retrieve', { refs: Array.from({ length: 21 }, () => 'n_x') })).isError, true);
  assert.equal((await call('session_get', { session_id: '../../etc' })).isError, true);
  const res = await Promise.all(Array.from({ length: 12 }, (_, i) => call('memory_search', { query: i % 2 ? 'agent loop' : 'tomato sun' })));
  assert.ok(res.every((r) => !r.isError && r.results.length > 0));
});

test('Streamable HTTP transport: auth, host check, sessions, tools, limits, shutdown', async () => {
  const b = Brain.open(root);
  const srv = await startMcpHttp(b, 0);
  const token = mcpToken();
  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).status, 401, 'token required');
  assert.equal((await post({}, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await fetch(srv.url, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${token}` })).status, 400, 'initialize first');
  assert.equal((await fetch(srv.url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: 'x'.repeat(1_100_000) })).status, 413);
  const client = new Client({ name: 'http-agent', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: { authorization: `Bearer ${token}`, 'x-brain-agent': 'http-agent' } } }));
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, TOOL_NAMES.length);
  const r: any = await client.callTool({ name: 'memory_search', arguments: { query: 'agent loop retries' } });
  assert.equal(JSON.parse(r.content[0].text).results[0].ref, ids.loop.id);
  const w: any = await client.callTool({ name: 'memory_create', arguments: { type: 'idea', title: 'HTTP-created idea', content: 'From HTTP', attribution: A } });
  assert.equal(JSON.parse(w.content[0].text).queued_for_review, true, 'default policy applies over HTTP too');
  assert.ok(b.audit.recent(20).some((e) => e.actor === 'http-agent' && e.action === 'mcp.memory_create'));
  await client.close();
  await srv.close();
  await assert.rejects(fetch(srv.url, { method: 'POST' }), 'server closed');
  b.close();
});

test('a storage failure surfaces as a tool error, not a crash', async () => {
  const b = Brain.open(root);
  const srv = await startMcpHttp(b, 0);
  const client = new Client({ name: 'db-fail', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: { authorization: `Bearer ${mcpToken()}` } } }));
  b.db.close(); // simulate the index becoming unavailable
  const r: any = await client.callTool({ name: 'memory_search', arguments: { query: 'agent' } });
  assert.equal(r.isError, true);
  assert.equal(JSON.parse(r.content[0].text).error, 'INTERNAL');
  await client.close(); await srv.close();
});
