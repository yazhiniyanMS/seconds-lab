import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseDocument } from 'yaml';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { err } from '../core/errors.ts';
import { appHome } from '../vault/home.ts';
import { atomicWrite } from '../core/atomic.ts';
import { mcpConfigs } from './config.ts';
import type { Brain } from '../brain.ts';

/**
 * MCP agent onboarding. Honest state model per client, each from separate evidence:
 *   detected    — the client's config file (or CLI) contains a "brainos" server entry
 *   installed   — BrainOS wrote that entry (recorded in ~/.brainos/mcp-installs.json)
 *   tested      — BrainOS launched the configured command itself, did the MCP handshake and called memory_search
 *   connected   — the audit log has an `mcp.connect` from that agent that is NOT a BrainOS test
 *   used        — the audit log has a successful tool call from that agent that is NOT a BrainOS test (last_success)
 * Revoke = the agent's capability in system/permissions.yaml is set to no read / no write; it is enforced on every call.
 * Identity is the `--agent` name in the configuration; it is attribution, not authentication, and a client could use another name.
 */
export interface ClientDef { id: string; name: string; agent: string; kind: 'json' | 'toml' | 'cli' | 'manual'; key?: 'mcpServers' | 'servers'; binary?: string; file?: () => string | null; note: string; docs: string }
const home = () => process.env.BRAINOS_CLIENT_HOME || homedir();
const mac = platform() === 'darwin';
export const CLIENTS: ClientDef[] = [
  { id: 'claude-code', name: 'Claude Code', agent: 'claude-code', kind: 'cli', binary: 'claude', file: () => join(home(), '.claude.json'), note: 'Installed with `claude mcp add` (user scope).', docs: 'Needs the `claude` CLI. You do not need to be logged in to add a server; the client must be logged in to use it.' },
  { id: 'claude-desktop', name: 'Claude Desktop', agent: 'claude-desktop', kind: 'json', key: 'mcpServers', file: () => (mac ? join(home(), 'Library/Application Support/Claude/claude_desktop_config.json') : join(home(), '.config/Claude/claude_desktop_config.json')), note: 'Adds an entry to claude_desktop_config.json. Restart Claude Desktop afterwards.', docs: '' },
  { id: 'codex', name: 'Codex CLI', agent: 'codex', kind: 'toml', binary: 'codex', file: () => join(process.env.CODEX_HOME || join(home(), '.codex'), 'config.toml'), note: 'Adds a [mcp_servers.brainos] table to ~/.codex/config.toml.', docs: '' },
  { id: 'cursor', name: 'Cursor', agent: 'cursor', kind: 'json', key: 'mcpServers', file: () => join(home(), '.cursor/mcp.json'), note: 'Adds an entry to ~/.cursor/mcp.json (global). Restart Cursor.', docs: '' },
  { id: 'vscode', name: 'VS Code', agent: 'vscode', kind: 'json', key: 'servers', file: () => (mac ? join(home(), 'Library/Application Support/Code/User/mcp.json') : join(home(), '.config/Code/User/mcp.json')), note: 'Adds a server to the user-level mcp.json. Reload VS Code.', docs: '' },
  { id: 'generic', name: 'Other MCP client', agent: 'generic-agent', kind: 'manual', note: 'Any client that can launch a stdio command or call the HTTP endpoint. Copy the configuration below.', docs: '' },
];
const def = (id: string) => CLIENTS.find((c) => c.id === id) ?? (() => { throw err('NOT_FOUND', `Unknown client ${id}`); })();

const installsFile = () => join(appHome(), 'mcp-installs.json');
const loadInstalls = (): Record<string, { at: string; file: string; backup?: string; vault: string }> => { try { return JSON.parse(readFileSync(installsFile(), 'utf8')); } catch { return {}; } };
const saveInstalls = (m: any) => atomicWrite(installsFile(), JSON.stringify(m, null, 2));

export function entryFor(vaultRoot: string, c: ClientDef) {
  const cfg = mcpConfigs(vaultRoot), args = [cfg.entry, '--vault', vaultRoot, '--agent', c.agent];
  return { command: cfg.node, args };
}
const whichBin = (b?: string): string | null => { if (!b) return null; try { return execFileSync('/usr/bin/which', [b], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null; } catch { return null; } };

/** Read-only: does the client's own config already contain a brainos entry? */
function configHasEntry(c: ClientDef): { present: boolean; error?: string } {
  const f = c.file?.(); if (!f || !existsSync(f)) return { present: false };
  try {
    const t = readFileSync(f, 'utf8');
    if (c.kind === 'toml') return { present: /^\s*\[mcp_servers\.brainos\]/m.test(t) };
    const j = JSON.parse(t); return { present: !!(j?.[c.key ?? 'mcpServers']?.brainos || (c.id === 'claude-code' && j?.mcpServers?.brainos)) };
  } catch (e: any) { return { present: false, error: `Cannot read ${f}: ${e.message}` }; }
}

export function agentAccess(vaultRoot: string, agent: string): { revoked: boolean; capability: any } {
  const p = join(vaultRoot, 'system/permissions.yaml'); if (!existsSync(p)) return { revoked: false, capability: null };
  const d: any = parseDocument(readFileSync(p, 'utf8')).toJS() ?? {}, a = d.agents?.[agent];
  return { revoked: !!a && a.read === false, capability: a ?? null };
}

export function clientStatus(brain: Brain, id: string) {
  const c = def(id), det = c.kind === 'manual' ? { present: false } : configHasEntry(c), inst = loadInstalls()[id];
  const rows = brain.audit.recent(500).filter((e) => e.actor === c.agent && e.action.startsWith('mcp.'));
  const isTest = (e: any) => String(e.detail ?? '').startsWith('connection-test');
  const real = rows.filter((e) => !isTest(e)), tests = rows.filter(isTest);
  const connect = real.find((e) => e.action === 'mcp.connect'), ok = real.find((e) => e.action !== 'mcp.connect' && e.outcome === 'ok'), lastTest = tests.find((e) => e.action !== 'mcp.connect' && e.outcome === 'ok');
  const acc = agentAccess(brain.vault.root, c.agent);
  const cfg = mcpConfigs(brain.vault.root);
  return {
    id, name: c.name, agent: c.agent, note: c.note, docs: c.docs, can_install: c.kind !== 'manual' && (c.kind !== 'cli' || !!whichBin(c.binary)), kind: c.kind,
    binary: c.binary ? whichBin(c.binary) : null, config_file: c.file?.() ?? null, config_error: (det as any).error,
    detected: det.present, installed: !!inst && det.present, installed_at: inst?.at ?? null,
    tested: lastTest?.at ?? null, last_connect: connect?.at ?? null, connected_client: connect?.detail ?? null, last_success: ok ? { at: ok.at, tool: ok.action.replace(/^mcp\./, '') } : null,
    calls: real.filter((e) => e.action !== 'mcp.connect').length, denied: real.filter((e) => e.outcome === 'denied').length, revoked: acc.revoked,
    config: c.kind === 'json' ? { file: c.file?.(), json: { [c.key!]: { brainos: c.key === 'servers' ? { type: 'stdio', ...entryFor(brain.vault.root, c) } : entryFor(brain.vault.root, c) } } }
      : c.kind === 'toml' ? { file: c.file?.(), toml: `[mcp_servers.brainos]\ncommand = ${JSON.stringify(cfg.node)}\nargs = ${JSON.stringify(entryFor(brain.vault.root, c).args)}\n` }
      : c.id === 'claude-code' ? { command: cfg.claude_code.command } : { json: cfg.generic_json },
  };
}
export const listClients = (brain: Brain) => CLIENTS.map((c) => clientStatus(brain, c.id));
export function history(brain: Brain, id: string, limit = 30) {
  const c = def(id);
  return brain.audit.recent(500).filter((e) => e.actor === c.agent && e.action.startsWith('mcp.')).slice(0, limit).map((e) => ({ at: e.at, tool: e.action.replace(/^mcp\./, ''), target: e.target, outcome: e.outcome, detail: e.detail, by_brainos_test: String(e.detail ?? '').startsWith('connection-test') }));
}

const backup = (f: string) => { if (!existsSync(f)) return undefined; const b = `${f}.brainos-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`; copyFileSync(f, b); return b; };

export function install(brain: Brain, id: string) {
  const c = def(id); if (c.kind === 'manual') throw err('VALIDATION', 'This client is configured manually: copy the configuration');
  const vault = brain.vault.root, e = entryFor(vault, c);
  if (c.kind === 'cli') {
    const bin = whichBin(c.binary); if (!bin) throw err('VALIDATION', `The \`${c.binary}\` command was not found on this computer. Install it, or copy the command and run it yourself.`);
    execFileSync(bin, ['mcp', 'add', 'brainos', '--scope', 'user', '--', e.command, ...e.args], { stdio: 'ignore', timeout: 30000, env: { ...process.env, HOME: home() } });
    const m = loadInstalls(); m[id] = { at: new Date().toISOString(), file: c.file!()!, vault }; saveInstalls(m); return clientStatus(brain, id);
  }
  const f = c.file!()!; mkdirSync(dirname(f), { recursive: true });
  let text = existsSync(f) ? readFileSync(f, 'utf8') : '';
  if (c.kind === 'toml') {
    if (/^\s*\[mcp_servers\.brainos\]/m.test(text)) throw err('EXISTS', `${f} already has a [mcp_servers.brainos] entry. Remove it first (Disconnect) so BrainOS never rewrites configuration it did not write.`);
    const b = backup(f); writeFileSync(f, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${text ? '\n' : ''}[mcp_servers.brainos]\ncommand = ${JSON.stringify(e.command)}\nargs = ${JSON.stringify(e.args)}\n`);
    const m = loadInstalls(); m[id] = { at: new Date().toISOString(), file: f, backup: b, vault }; saveInstalls(m);
  } else {
    let j: any = {}; if (text.trim()) { try { j = JSON.parse(text); } catch (x: any) { throw err('VALIDATION', `${f} is not valid JSON (${x.message}); not touching it. Fix it or copy the configuration manually.`); } }
    if (j === null || typeof j !== 'object' || Array.isArray(j)) throw err('VALIDATION', `${f} has an unexpected shape; not touching it`);
    const k = c.key!; j[k] = j[k] ?? {}; if (j[k].brainos) throw err('EXISTS', `${f} already has a "brainos" server. Disconnect it first.`);
    const b = backup(f); j[k].brainos = k === 'servers' ? { type: 'stdio', ...e } : e; writeFileSync(f, JSON.stringify(j, null, 2) + '\n');
    const m = loadInstalls(); m[id] = { at: new Date().toISOString(), file: f, backup: b, vault }; saveInstalls(m);
  }
  return clientStatus(brain, id);
}
export function uninstall(brain: Brain, id: string) {
  const c = def(id), m = loadInstalls();
  if (c.kind === 'cli') { const bin = whichBin(c.binary); if (bin) { try { execFileSync(bin, ['mcp', 'remove', 'brainos', '--scope', 'user'], { stdio: 'ignore', timeout: 30000, env: { ...process.env, HOME: home() } }); } catch { /* not present */ } } }
  else if (c.kind !== 'manual') {
    const f = c.file!()!; if (existsSync(f)) {
      let t = readFileSync(f, 'utf8'); backup(f);
      if (c.kind === 'toml') t = t.replace(/\n?\[mcp_servers\.brainos\]\n(?:(?!\[).*\n?)*/m, '\n').replace(/\n{3,}/g, '\n\n');
      else { let j: any; try { j = JSON.parse(t); } catch (x: any) { throw err('VALIDATION', `${f} is not valid JSON (${x.message}); not touching it`); } if (j?.[c.key!]?.brainos) delete j[c.key!].brainos; t = JSON.stringify(j, null, 2) + '\n'; }
      writeFileSync(f, t);
    }
  }
  delete m[id]; saveInstalls(m); return clientStatus(brain, id);
}

/** Revoke / restore an agent: permissions.yaml (comments preserved). Enforced on every MCP call; takes effect without restarting anything. */
export function setAccess(brain: Brain, id: string, enabled: boolean) {
  const c = def(id), p = join(brain.vault.root, 'system/permissions.yaml'), doc = parseDocument(existsSync(p) ? readFileSync(p, 'utf8') : 'default: {}\n');
  if (!doc.has('agents') || !doc.get('agents')) doc.set('agents', doc.createNode({}));
  if (enabled) doc.deleteIn(['agents', c.agent]); else doc.setIn(['agents', c.agent], doc.createNode({ read: false, write: 'none', delete: false, include_sensitive: false }));
  brain.vault.write('system/permissions.yaml', String(doc));
  brain.audit.log({ actor: 'user', action: enabled ? 'mcp.access-restored' : 'mcp.access-revoked', target: c.agent, outcome: 'ok' });
  return clientStatus(brain, id);
}

/** BrainOS launches the configured stdio command itself, does the MCP handshake and calls memory_search. Proves the configuration launches and answers — NOT that the client app uses it. */
export async function testClient(brain: Brain, id: string) {
  const c = def(id), e = entryFor(brain.vault.root, c), steps: { name: string; ok: boolean; ms: number; detail?: string }[] = [];
  const step = async <T,>(name: string, f: () => Promise<T>): Promise<T | undefined> => { const t = Date.now(); try { const r = await f(); steps.push({ name, ok: true, ms: Date.now() - t }); return r; } catch (x: any) { steps.push({ name, ok: false, ms: Date.now() - t, detail: String(x?.message ?? x).slice(0, 300) }); return undefined; } };
  const client = new Client({ name: `brainos-connection-test (${c.name})`, version: '1' }, { capabilities: {} });
  const transport = new StdioClientTransport({ command: e.command, args: e.args, env: { ...process.env, BRAINOS_CONNECTION_TEST: '1', BRAIN_AGENT: c.agent } as any, stderr: 'ignore' });
  let result: any;
  let timer: any; const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timed out after 20 s')), 20000); });
  try {
    await step('Launch the configured command and complete the MCP handshake', () => Promise.race([client.connect(transport), timeout]));
    if (steps.at(-1)?.ok) {
      const tools = await step('List tools', () => client.listTools());
      if (tools && !(tools as any).tools.some((t: any) => t.name === 'memory_search')) steps.push({ name: 'memory_search is exposed', ok: false, ms: 0 });
      result = await step('Call memory_search', () => client.callTool({ name: 'memory_search', arguments: { query: 'a', limit: 3 } as any }));
      if (result) { const text = (result.content?.[0] as any)?.text ?? ''; if (result.isError) { let msg = text; try { msg = JSON.parse(text).message ?? text; } catch { /* plain */ } steps[steps.length - 1] = { ...steps.at(-1)!, ok: false, detail: msg }; } }
    }
  } finally { clearTimeout(timer); try { await client.close(); } catch { /* already closed */ } }
  const ok = steps.every((s) => s.ok);
  brain.audit.log({ actor: 'user', action: 'mcp.test', target: c.agent, outcome: ok ? 'ok' : 'error', detail: steps.filter((s) => !s.ok).map((s) => s.detail).join('; ') || undefined });
  return { ok, steps, agent: c.agent, note: 'BrainOS launched the configured command itself. This proves the configuration works; the client app has not necessarily used it.' };
}
