import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { freshBrain, seed, USER } from './helpers.ts';
import { TOOL_NAMES } from '../src/mcp/server.ts';
import { Brain } from '../src/brain.ts';

const ENTRY = fileURLToPath(new URL('../src/mcp/stdio.ts', import.meta.url));
const b = freshBrain('mcp');
const ids = seed(b);
const root = b.vault.root;
b.close();

const clients: Client[] = [];
/** Spawn the real stdio server as a separate process and connect a real MCP client. */
async function connect(agent: string) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [ENTRY, '--vault', root], env: { ...process.env, BRAIN_AGENT: agent } as Record<string, string>, stderr: 'ignore' });
  const client = new Client({ name: agent, version: '1.0.0' });
  await client.connect(transport);
  clients.push(client);
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r: any = await c.callTool({ name, arguments: args });
  return { error: !!r.isError, data: JSON.parse(r.content[0].text) };
};
after(async () => { for (const c of clients) await c.close(); });

test('handshake and tool listing over stdio', async () => {
  const c = await connect('test-reader');
  assert.equal(c.getServerVersion()?.name, 'brainos');
  const tools = (await c.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
  for (const t of tools) { assert.ok(t.description && t.description.length > 20, t.name); assert.equal(t.inputSchema.type, 'object'); }
  assert.equal(tools.find((t) => t.name === 'memory_search')!.annotations?.readOnlyHint, true);
});

test('retrieval: search, get, context, project status, manual read', async () => {
  const c = await connect('test-reader');
  const s = await call(c, 'memory_search', { query: 'agent loop tool call retries' });
  assert.equal(s.data.results[0].ref, ids.loop.id);
  const g = await call(c, 'memory_get', { ref: ids.loop.id });
  assert.equal(g.data.title, ids.loop.title);
  const ctx = await call(c, 'memory_context', { task: 'fix provider tool calling', project: 'nexus', preset: 'minimal' });
  assert.ok(ctx.data.used_tokens <= ctx.data.budget);
  assert.match(ctx.data.context, /Agent loop retries/);
  const st = await call(c, 'project_status', { project: 'nexus' });
  assert.equal(st.data.meta.slug, 'nexus');
  const toc = await call(c, 'manual_read', { path: 'projects/nexus/STATUS.md' });
  assert.ok(toc.data.toc.length > 0);
  const bad = await call(c, 'manual_read', { path: '../../etc/passwd' });
  assert.equal(bad.error, true);
});

test('sensitive memories are never returned to agents by default; secret never', async () => {
  const c = await connect('test-reader');
  const s = await call(c, 'memory_search', { query: 'bank PIN notebook' });
  assert.equal(s.data.results.length, 0);
  const s2 = await call(c, 'memory_search', { query: 'bank PIN notebook', include_sensitive: true });
  assert.equal(s2.data.results.length, 0, 'default policy: include_sensitive=false for agents');
  const g = await call(c, 'memory_get', { ref: ids.secret.id });
  assert.equal(g.error, true);
  assert.equal(g.data.error, 'PERMISSION_DENIED');
});

test('default policy: agent writes are queued for review, deletes denied', async () => {
  const c = await connect('untrusted-agent');
  const w = await call(c, 'memory_save', { type: 'fact', title: 'Agent-observed: CI uses GitHub Actions', content: 'Workflows in .github/workflows.', project: 'nexus', confidence: 0.8, source: 'repo scan' });
  assert.equal(w.data.queued_for_review, true);
  const d = await call(c, 'memory_archive', { id: ids.tomato.id, reason: 'test' });
  assert.equal(d.data.error, 'PERMISSION_DENIED');
  const t = await call(c, 'task_update', { project: 'nexus', add: 'should be denied' });
  assert.equal(t.data.error, 'PERMISSION_DENIED');
  const br = Brain.open(root);
  assert.ok(br.inbox.list().some((p) => p.title === 'Agent-observed: CI uses GitHub Actions'));
  assert.equal(br.neurons.list().filter((n) => n.title.startsWith('Agent-observed')).length, 0);
  const audit = br.audit.recent(50).filter((e) => e.actor === 'untrusted-agent');
  assert.ok(audit.some((e) => e.action === 'mcp.memory_save' && e.outcome === 'proposed'));
  assert.ok(audit.some((e) => e.action === 'mcp.memory_archive' && e.outcome === 'denied'));
  br.close();
});

test('trusted agent with direct write to one project only', async () => {
  writeFileSync(join(root, 'system/permissions.yaml'), `default: { read: true, include_sensitive: false, write: propose, delete: false, projects: ['*'] }\nagents:\n  trusted-coder: { write: direct, projects: [nexus] }\n  readonly-bot: { write: none }\n`);
  const c = await connect('trusted-coder');
  const w = await call(c, 'memory_save', { type: 'decision', title: 'Adopt structured logging', content: 'Use pino JSON logs.', project: 'nexus', confidence: 0.9 });
  assert.equal(w.data.saved, true);
  const other = await call(c, 'memory_save', { type: 'fact', title: 'Basil likes heat', project: 'garden' });
  assert.equal(other.data.error, 'PERMISSION_DENIED');
  const l = await call(c, 'memory_link', { src: w.data.id, rel: 'depends_on', dst: ids.provider.id });
  assert.equal(l.data.linked, true);
  const u = await call(c, 'memory_update', { id: w.data.id, reason: 'clarify', patch: { content: 'Use pino JSON logs with request ids.' } });
  assert.equal(u.data.updated, true);
  const tk = await call(c, 'task_update', { project: 'nexus', add: 'Wire pino into the agent loop' });
  assert.ok(tk.data.tasks.some((t: any) => t.text === 'Wire pino into the agent loop'));
  const ro = await connect('readonly-bot');
  const r2 = await call(ro, 'memory_save', { type: 'fact', title: 'nope' });
  assert.equal(r2.data.error, 'PERMISSION_DENIED');
  const br = Brain.open(root);
  assert.equal(br.neurons.get(w.data.id).provenance[0].agent, 'trusted-coder');
  br.close();
});

test('invalid input is rejected with a clear error, not a crash', async () => {
  const c = await connect('test-reader');
  const r: any = await c.callTool({ name: 'memory_get', arguments: {} });
  assert.equal(r.isError, true);
  const r2 = await call(c, 'memory_get', { ref: 'n_doesnotexist0000000' });
  assert.equal(r2.data.error, 'NOT_FOUND');
});
