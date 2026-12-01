import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { freshBrain, seed } from './helpers.ts';

const ENTRY = fileURLToPath(new URL('../src/mcp/stdio.ts', import.meta.url));
const b = freshBrain('handoff');
seed(b);
const root = b.vault.root;
b.close();
const open: Client[] = [];
after(async () => { for (const c of open) await c.close(); });
async function agent(name: string) {
  const c = new Client({ name, version: '1' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [ENTRY, '--vault', root], env: { ...process.env, BRAIN_AGENT: name } as Record<string, string>, stderr: 'ignore' }));
  open.push(c);
  return async (tool: string, args: any) => JSON.parse(((await c.callTool({ name: tool, arguments: args })) as any).content[0].text);
}

test('agent A stops with a handoff; agent B resumes from memory alone', async () => {
  const a = await agent('claude-code');
  const h = await a('project_handoff', { project: 'nexus', objective: 'Fix the SSE streaming parser final-chunk bug', model: 'claude-opus',
    completed: ['Reproduced the bug with a provider that omits the trailing newline'], files_modified: ['src/stream/sse.ts'],
    test_results: '1 failing test added (expected)', decisions: ['Flush the buffer on connection close'], unfinished: ['Implement flush-on-close in SseParser'],
    next_actions: ['Make the failing test pass', 'Run the provider integration suite'] });
  assert.match(h.path, /^projects\/nexus\/sessions\/.*claude-code\.md$/);
  await a('project_update', { project: 'nexus', state: 'SSE bug reproduced; fix in progress' }); // queued under default policy

  const bAgent = await agent('codex');
  const r = await bAgent('project_resume', { project: 'nexus' });
  assert.equal(r.latest_handoff.agent, 'claude-code');
  assert.match(r.latest_handoff.body, /Implement flush-on-close in SseParser/);
  assert.match(r.latest_handoff.body, /Make the failing test pass/);
  assert.match(r.latest_handoff.body, /src\/stream\/sse\.ts/);
  const ctx = await bAgent('memory_context', { task: 'continue fixing the streaming parser', project: 'nexus', preset: 'historical' });
  assert.ok(ctx.included.some((i: any) => i.ref.includes('/sessions/')), 'handoff reachable through context engine');
  assert.ok(ctx.included.some((i: any) => /Streaming parser drops final chunk/.test(i.title)));
});
