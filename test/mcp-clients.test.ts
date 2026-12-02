/* Real MCP onboarding tests: these launch the actual stdio server (node src/mcp/stdio.ts) and speak real MCP to it through the
   SDK client. Client config files live in a temp "home" (BRAINOS_CLIENT_HOME) so no real Codex/Claude/Cursor config is touched. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { freshBrain, seed } from './helpers.ts';
import { clientStatus, install, uninstall, setAccess, testClient, history, listClients } from '../src/mcp/clients.ts';

const home = mkdtempSync(join(tmpdir(), 'brainos-clienthome-')); process.env.BRAINOS_CLIENT_HOME = home; process.env.CODEX_HOME = join(home, '.codex');
const b = freshBrain('mcpc'); seed(b);

test('state starts empty and honest: nothing detected, installed, connected or used', () => {
  for (const c of listClients(b)) { assert.equal(c.installed, false); assert.equal(c.last_connect, null); assert.equal(c.last_success, null); assert.equal(c.tested, null); }
});
test('install writes the client config with a backup, is idempotent-safe, and refuses to rewrite what it did not write', () => {
  mkdirSync(join(home, '.cursor'), { recursive: true }); writeFileSync(join(home, '.cursor/mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  const s = install(b, 'cursor'); assert.equal(s.detected, true); assert.equal(s.installed, true);
  const j = JSON.parse(readFileSync(join(home, '.cursor/mcp.json'), 'utf8')); assert.ok(j.mcpServers.other, 'existing servers kept'); assert.deepEqual(j.mcpServers.brainos.args.slice(-2), ['--agent', 'cursor']);
  assert.ok(readdirSync(join(home, '.cursor')).some((f) => f.includes('brainos-backup')), 'backup made');
  assert.throws(() => install(b, 'cursor'), /already has/);
  uninstall(b, 'cursor'); assert.ok(!JSON.parse(readFileSync(join(home, '.cursor/mcp.json'), 'utf8')).mcpServers.brainos); assert.ok(JSON.parse(readFileSync(join(home, '.cursor/mcp.json'), 'utf8')).mcpServers.other);
});
test('codex: TOML block appended, other settings kept, removed cleanly on disconnect', () => {
  mkdirSync(join(home, '.codex'), { recursive: true }); writeFileSync(join(home, '.codex/config.toml'), 'model = "x"\n\n[mcp_servers.other]\ncommand = "y"\n');
  const s = install(b, 'codex'); assert.equal(s.installed, true);
  const t = readFileSync(join(home, '.codex/config.toml'), 'utf8'); assert.match(t, /model = "x"/); assert.match(t, /\[mcp_servers\.other\]/); assert.match(t, /\[mcp_servers\.brainos\]/); assert.match(t, /--agent/);
  uninstall(b, 'codex'); const after = readFileSync(join(home, '.codex/config.toml'), 'utf8'); assert.ok(!/brainos/.test(after) && /\[mcp_servers\.other\]/.test(after) && /model = "x"/.test(after));
});
test('corrupt client config is never overwritten', () => {
  mkdirSync(join(home, 'Library/Application Support/Claude'), { recursive: true }); const f = join(home, 'Library/Application Support/Claude/claude_desktop_config.json'); writeFileSync(f, '{ broken');
  assert.throws(() => install(b, 'claude-desktop'), /not valid JSON/); assert.equal(readFileSync(f, 'utf8'), '{ broken');
});
test('REAL connection test: launches the configured stdio command, handshakes, calls memory_search; recorded as a BrainOS test, not as client usage', async () => {
  const r = await testClient(b, 'codex'); assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.deepEqual(r.steps.map((s) => s.name), ['Launch the configured command and complete the MCP handshake', 'List tools', 'Call memory_search']);
  const st = clientStatus(b, 'codex'); assert.ok(st.tested, 'tested time recorded'); assert.equal(st.last_connect, null, 'a BrainOS test is not a client connection'); assert.equal(st.last_success, null);
  const h = history(b, 'codex'); assert.ok(h.length >= 2 && h.every((x) => x.by_brainos_test));
});
test('REAL revoke: after revoking, the same tool call is denied and logged; restore brings it back', async () => {
  const s = setAccess(b, 'codex', false); assert.equal(s.revoked, true);
  assert.match(readFileSync(join(b.vault.root, 'system/permissions.yaml'), 'utf8'), /codex:/);
  const denied = await testClient(b, 'codex'); assert.equal(denied.ok, false); assert.match(JSON.stringify(denied.steps), /no read access/i);
  assert.ok(history(b, 'codex').some((x) => x.outcome === 'denied'));
  setAccess(b, 'codex', true); assert.equal(clientStatus(b, 'codex').revoked, false);
  assert.equal((await testClient(b, 'codex')).ok, true);
});
