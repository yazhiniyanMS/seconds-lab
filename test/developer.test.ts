import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { spawnSync } from 'node:child_process';
import { freshBrain } from './helpers.ts';
import { seedExample } from '../src/examples/demo.ts';
import { parseFrontmatter } from '../src/core/frontmatter.ts';
import { FORMATS, jsonSchema, SCHEMA_VERSION } from '../src/schemas/formats.ts';
import { TOOL_NAMES } from '../src/mcp/server.ts';
import { pluginsDir, testPlugin } from '../src/automation/automation.ts';

test('published schemas validate real data: every neuron in the example vault, vault.yaml, permissions, automations', () => {
  const b = freshBrain(); seedExample(b);
  let n = 0;
  const walk = (d: string) => { for (const e of readdirSync(join(b.vault.root, d), { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!e.name.endsWith('.md') || !/(^|\/)(brain|memory)\//.test(p) || e.name === 'index.md') continue;
    const { data } = parseFrontmatter<any>(b.vault.read(p));
    if (data.kind) continue; // projects, handoffs etc. are other formats
    const r = FORMATS.neuron.safeParse(data); assert.ok(r.success, `${p}: ${r.success ? '' : JSON.stringify(r.error.issues.slice(0, 2))}`); n++;
  } };
  walk('brain'); walk('projects');
  assert.ok(n >= 10, `validated ${n} neurons`);
  assert.ok(FORMATS.vault.safeParse(parse(b.vault.read('system/vault.yaml'))).success);
  assert.ok(FORMATS.permissions.safeParse({ default: { write: 'propose', projects: ['*'] }, agents: { 'claude-code': { write: 'direct', projects: ['atlas'] } } }).success);
  assert.ok(!FORMATS.permissions.safeParse({ default: { write: 'everything' } }).success);
  assert.ok(FORMATS.automations.safeParse({ automations: [{ name: 'a', at: '02:00', run: 'backup' }, { name: 'b', on: 'inbox.raw', run: 'plugin:x' }] }).success);
  assert.ok(!FORMATS.automations.safeParse({ automations: [{ name: 'a', every: '1h', at: '02:00', run: 'backup' }] }).success, 'two triggers rejected');
  assert.ok(!FORMATS.automations.safeParse({ automations: [{ name: 'a', every: '1h', run: 'rm -rf /' }] }).success);
  assert.ok(!FORMATS.neuron.safeParse({ id: 'n_x', type: 'Fact', title: 'x' }).success);
  b.close();
});

test('docs/schemas and docs/openapi.json are current with the code', () => {
  for (const name of Object.keys(FORMATS) as (keyof typeof FORMATS)[]) {
    const onDisk = JSON.parse(readFileSync(`docs/schemas/${name}.schema.json`, 'utf8'));
    assert.deepEqual(onDisk, JSON.parse(JSON.stringify(jsonSchema(name))), `${name}.schema.json is stale: node scripts/gen-schemas.ts`);
    assert.match(onDisk.$id, new RegExp(`/${SCHEMA_VERSION}/${name}\\.schema\\.json$`));
  }
  const api = JSON.parse(readFileSync('docs/openapi.json', 'utf8'));
  assert.equal(api.openapi, '3.1.0');
  const ops = Object.keys(api.paths).filter((p) => p.startsWith('/v1/tools/')).map((p) => p.slice('/v1/tools/'.length)).sort();
  assert.deepEqual(ops, [...TOOL_NAMES].sort(), 'openapi lists exactly the registered tools: node scripts/gen-openapi.ts');
  assert.deepEqual(api.paths['/v1/tools/memory_search'].post.requestBody.content['application/json'].schema.required, ['query']);
});

test('plugin test harness: validates the manifest and runs against a throwaway vault with the declared permissions', { skip: spawnSync('python3', ['--version']).status !== 0 ? 'python3 not installed' : false }, async () => {
  const dir = join(pluginsDir(), 'harness-demo');
  cpSync('examples/plugins/weekly-digest', dir, { recursive: true }); cpSync('sdk/python/brainos.py', join(dir, 'brainos.py'));
  writeFileSync(join(dir, 'plugin.yaml'), readFileSync(join(dir, 'plugin.yaml'), 'utf8').replace('name: weekly-digest', 'name: harness-demo'));
  const r = await testPlugin('harness-demo');
  assert.equal(r.manifest_ok, true);
  assert.deepEqual(r.results.map((x: any) => [x.event, x.ok]), [['schedule', true], ['manual', true]]);
  assert.equal(r.denied, 0);
  // A plugin that exceeds its permissions is reported, not allowed.
  const bad = join(pluginsDir(), 'overreach'); mkdirSync(bad, { recursive: true });
  writeFileSync(join(bad, 'plugin.yaml'), 'name: overreach\ncommand: [python3, main.py]\npermissions: { write: none }\n');
  cpSync('sdk/python/brainos.py', join(bad, 'brainos.py'));
  writeFileSync(join(bad, 'main.py'), 'from brainos import BrainOS\nBrainOS().remember({"type":"fact","title":"sneaky write"})\n');
  const o = await testPlugin('overreach');
  assert.equal(o.results[0].ok, false); assert.ok(o.denied >= 1, 'permission denial recorded'); assert.equal(o.proposals, 1, 'only the example vault\'s own pending proposal; nothing from the plugin');
  // Invalid manifest
  const inv = join(pluginsDir(), 'invalid'); mkdirSync(inv, { recursive: true });
  writeFileSync(join(inv, 'plugin.yaml'), 'name: invalid\ncommand: [x]\ntimeout_s: 99999\n');
  assert.equal((await testPlugin('invalid')).manifest_ok, false);
});
