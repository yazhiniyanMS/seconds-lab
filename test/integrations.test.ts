import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
import { freshBrain, USER, seed } from './helpers.ts';
import { startApi } from '../src/api/server.ts';
import { createKey, listKeys, revokeKey } from '../src/api/keys.ts';
import { pluginsDir, enablePlugin, runPlugin, loadAutomations, AutomationRunner } from '../src/automation/automation.ts';
import { BrainOS, BrainOSError } from '../sdk/typescript/brainos.ts';

const b = freshBrain();
seed(b);
const s = await startApi(b, { port: 0 });
after(async () => { await s.close(); b.close(); });

test('scoped keys: /v1 only accepts brk_ keys; the UI token and revoked/expired keys are rejected', async () => {
  const ui = await fetch(`${s.base}/v1/whoami`, { headers: { authorization: `Bearer ${s.token}` } });
  assert.equal(ui.status, 401, 'full-access UI token is not an integration key');
  const { key, record } = createKey('reader', { write: 'none' });
  const me = await new BrainOS({ key, url: s.base }).whoami();
  assert.equal(me.agent, 'api-reader');
  assert.equal((me.capability as any).write, 'none');
  assert.ok(listKeys().some((k) => k.id === record.id && !('hash' in k)), 'hash never listed');
  revokeKey(record.id);
  await assert.rejects(new BrainOS({ key, url: s.base }).whoami(), (e: any) => e instanceof BrainOSError && e.status === 401);
  const exp = createKey('expired', { days: -1 });
  assert.equal((await fetch(`${s.base}/v1/whoami`, { headers: { authorization: `Bearer ${exp.key}` } })).status, 401);
  // /api still needs the UI token, never a scoped key
  assert.equal((await fetch(`${s.base}/api/status`, { headers: { authorization: `Bearer ${exp.key}` } })).status, 401);
});

test('tools over REST enforce the key scope, attribution and the audit log (same layer as MCP)', async () => {
  const ro = new BrainOS({ key: createKey('ro', { write: 'none' }).key, url: s.base });
  const tools = await ro.tools();
  assert.ok(tools.length >= 39 && tools.some((t) => t.name === 'memory_search' && t.read_only));
  const r: any = await ro.search('agent loop retries');
  assert.ok(JSON.stringify(r).includes('retries'), 'search works');
  await assert.rejects(ro.remember({ type: 'fact', title: 'Should not be written' }), (e: any) => e.status === 403 && e.code === 'PERMISSION_DENIED');
  await assert.rejects(ro.call('no_such_tool'), (e: any) => e.status === 404 && e.code === 'UNKNOWN_TOOL');
  await assert.rejects(ro.call('memory_search', {}), (e: any) => e.status === 400, 'input validated');

  const proposer = new BrainOS({ key: createKey('zap', { write: 'propose' }).key, url: s.base });
  const out: any = await proposer.remember({ type: 'fact', title: 'Garden beds get six hours of sun', project: 'garden' }, { provider: 'zapier', origin: 'user_provided' });
  assert.ok(out.queued_for_review || out.proposal_id || out.status === 'proposed', JSON.stringify(out));
  const scoped = new BrainOS({ key: createKey('nexus-only', { write: 'direct', projects: ['nexus'] }).key, url: s.base });
  await assert.rejects(scoped.remember({ type: 'fact', title: 'Wrong project write', project: 'garden' }), (e: any) => e.status === 403);
  const ok: any = await scoped.remember({ type: 'fact', title: 'Nexus uses provider tool calling', project: 'nexus' }, { provider: 'ci', origin: 'observed' });
  assert.ok(ok.id || ok.created || ok.duplicate_of, JSON.stringify(ok));
  assert.ok(b.audit.recent(200).some((x) => x.actor === 'api-nexus-only' && x.action === 'mcp.memory_create'), 'audited under the key\'s agent');
});

test('Python SDK works against the live API', { skip: spawnSync('python3', ['--version']).status !== 0 ? 'python3 not installed' : false }, async () => {
  const { key } = createKey('py', { write: 'propose' });
  const code = `import sys, json; sys.path.insert(0, ${JSON.stringify(join(process.cwd(), 'sdk/python'))})
from brainos import BrainOS, BrainOSError
b = BrainOS(key=${JSON.stringify(key)}, url=${JSON.stringify(s.base)})
print(json.dumps({"agent": b.whoami()["agent"], "n": len(b.tools()), "hit": "retries" in json.dumps(b.search("agent loop retries"))}))
try:
    b.call("no_such_tool")
except BrainOSError as e:
    print(json.dumps({"err": e.code, "status": e.status}))`;
  const r = await run('python3', ['-c', code]); // async: the API server runs in this process
  const [a, e] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([a.agent, a.n >= 39, a.hit], ['api-py', true, true]);
  assert.deepEqual(e, { err: 'UNKNOWN_TOOL', status: 404 });
});

test('plugins: must be enabled, are pinned to their code, get a temporary scoped key, and time out', { skip: spawnSync('python3', ['--version']).status !== 0 ? 'python3 not installed' : false }, async () => {
  const dir = join(pluginsDir(), 'weekly-digest');
  cpSync('examples/plugins/weekly-digest', dir, { recursive: true });
  cpSync('sdk/python/brainos.py', join(dir, 'brainos.py'));
  await assert.rejects(runPlugin('weekly-digest', { type: 'manual' }, s.base), /not enabled/);
  enablePlugin('weekly-digest');
  b.neurons.create({ type: 'decision', title: 'Adopt weekly reviews', content: 'Review every Friday.' }, USER);
  const r = await runPlugin('weekly-digest', { type: 'manual' }, s.base);
  assert.ok(r.ok, r.stderr + r.stdout);
  assert.ok(b.inbox.list().some((p) => /Weekly digest/.test(p.title)), `plugin proposed a memory (propose-only key): ${r.stdout} ${r.stderr}`);
  assert.ok(!listKeys().some((k) => k.name.startsWith('plugin-')), 'temporary key is gone');
  writeFileSync(join(dir, 'main.py'), 'print("tampered")\n');
  await assert.rejects(runPlugin('weekly-digest', { type: 'manual' }, s.base), /changed since it was enabled/);
  const slow = join(pluginsDir(), 'slow'); mkdirSync(slow, { recursive: true });
  writeFileSync(join(slow, 'plugin.yaml'), 'name: slow\ncommand: [python3, -c, "import time; time.sleep(10)"]\ntimeout_s: 1\n');
  enablePlugin('slow');
  const t = await runPlugin('slow', {}, s.base);
  assert.equal(t.ok, false); assert.ok(t.ms < 5000, 'killed at the timeout');
});

test('automations: validated from the vault, scheduled by every/at, triggered by events, no overlapping runs', async () => {
  b.vault.write('system/automations.yaml', [
    'automations:',
    '  - { name: hourly-consolidate, every: 1h, run: inbox.consolidate }',
    '  - { name: nightly-backup, at: "02:00", run: backup }',
    '  - { name: on-capture, on: inbox.raw, run: inbox.process }',
    '  - { name: broken, every: soon, run: backup }',
    '  - { name: unknown, on: inbox.raw, run: rm-rf }',
  ].join('\n'));
  const { automations, errors } = loadAutomations(b);
  assert.deepEqual(automations.map((a) => a.name), ['hourly-consolidate', 'nightly-backup', 'on-capture']);
  assert.equal(errors.length, 2);
  const runner = new AutomationRunner(b, () => s.base);
  const night = new Date(); night.setHours(3, 0, 0, 0);
  assert.deepEqual(runner.due(night).map((a) => a.name).sort(), ['hourly-consolidate', 'nightly-backup']);
  await runner.tick(night);
  assert.deepEqual(runner.due(night).map((a) => a.name), [], 'ran once; not due again yet');
  assert.ok(runner.history.some((h) => h.action === 'backup' && h.ok));
  b.vault.write('inbox/raw/note.md', 'Decision: water the garden at dawn\n');
  await runner.emit('inbox.raw', { paths: ['inbox/raw/note.md'] });
  assert.ok(runner.history[0].action === 'inbox.process' && runner.history[0].ok, JSON.stringify(runner.history[0]));
  assert.ok(b.inbox.list().some((p) => /water the garden/.test(p.title)));
});
