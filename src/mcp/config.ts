import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/**
 * Client configuration snippets (docs/MCP_SETUP.md). Writing them into a client is done only by an explicit Connect action (src/mcp/clients.ts).
 * `verified` records which clients were actually tested end-to-end (see docs/MCP_CLIENTS.md); others are documented
 * formats that have not been exercised here.
 */
export const VERIFIED_CLIENTS: Record<string, string> = {
  'codex-stdio': 'Codex CLI 0.172.0 (`codex exec` with -c mcp_servers overrides, stdio): memory_search, project_resume, memory_create with attribution — 2026-12-01',
  'mcp-sdk-stdio': '@modelcontextprotocol/sdk 1.32.2 Client over stdio (automated tests)',
  'mcp-sdk-http': '@modelcontextprotocol/sdk 1.32.2 Client over Streamable HTTP (automated tests)',
};
/** Documented but not exercised here (with the reason). */
export const UNVERIFIED_CLIENTS: Record<string, string> = {
  'claude-code': 'CLI 2.1.329 installed but not logged in on this machine; config format from Claude Code docs',
  'claude-desktop': 'not installed/tested here', cursor: 'not installed', vscode: 'not tested',
};

/** Structured view of known clients for the UI. `verified` = actually exercised (evidence says how); nothing is claimed beyond that. */
export interface KnownClient { id: string; agent: string; name: string; version: string; transport: 'stdio' | 'http' | 'stdio / http'; verified: boolean; evidence: string }
export const KNOWN_CLIENTS: KnownClient[] = [
  { id: 'codex', agent: 'codex', name: 'Codex CLI', version: '0.172.0', transport: 'stdio', verified: true, evidence: VERIFIED_CLIENTS['codex-stdio'] },
  { id: 'sdk-stdio', agent: 'mcp-sdk', name: 'MCP TypeScript SDK client', version: '1.32.2', transport: 'stdio', verified: true, evidence: VERIFIED_CLIENTS['mcp-sdk-stdio'] },
  { id: 'sdk-http', agent: 'mcp-sdk', name: 'MCP TypeScript SDK client', version: '1.32.2', transport: 'http', verified: true, evidence: VERIFIED_CLIENTS['mcp-sdk-http'] },
  { id: 'claude-code', agent: 'claude-code', name: 'Claude Code', version: '2.1.329', transport: 'stdio / http', verified: false, evidence: UNVERIFIED_CLIENTS['claude-code'] },
  { id: 'claude-desktop', agent: 'claude-desktop', name: 'Claude Desktop', version: '—', transport: 'stdio', verified: false, evidence: UNVERIFIED_CLIENTS['claude-desktop'] },
  { id: 'cursor', agent: 'cursor', name: 'Cursor', version: '—', transport: 'stdio', verified: false, evidence: UNVERIFIED_CLIENTS.cursor },
  { id: 'vscode', agent: 'vscode', name: 'VS Code', version: '—', transport: 'stdio', verified: false, evidence: UNVERIFIED_CLIENTS.vscode },
];

export function mcpConfigs(vaultRoot: string, opts: { httpUrl?: string; token?: string } = {}) {
  const entry = resolve(fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './stdio.ts' : './stdio.js', import.meta.url)));
  const node = process.execPath;
  const args = (agent: string) => [entry, '--vault', vaultRoot, '--agent', agent];
  const q = (s: string) => (/[\s"'$]/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : s);
  const url = opts.httpUrl ?? 'http://127.0.0.1:7878/mcp';
  const tok = opts.token ?? '<MCP_TOKEN from `brain mcp config --show-token`>';
  const stdio = (agent: string) => ({ command: node, args: args(agent) });
  return {
    entry, node, http_url: url, verified: VERIFIED_CLIENTS, unverified: UNVERIFIED_CLIENTS,
    claude_code: {
      command: `claude mcp add brainos --scope user -- ${[node, ...args('claude-code')].map(q).join(' ')}`,
      http_command: `claude mcp add --transport http brainos ${url} --header ${q(`Authorization: Bearer ${tok}`)} --header 'X-Brain-Agent: claude-code'`,
      note: 'Run once in a terminal. Verify with `claude mcp list` (should show brainos: connected).',
    },
    claude_desktop: { file: '~/Library/Application Support/Claude/claude_desktop_config.json (macOS)', json: { mcpServers: { brainos: stdio('claude-desktop') } } },
    codex: {
      file: '~/.codex/config.toml',
      toml: `[mcp_servers.brainos]\ncommand = ${JSON.stringify(node)}\nargs = ${JSON.stringify(args('codex'))}\n`,
      note: 'Append to the file, then run `codex mcp list` to verify.',
    },
    cursor: { file: '.cursor/mcp.json (project) or ~/.cursor/mcp.json (global)', json: { mcpServers: { brainos: stdio('cursor') } } },
    vscode: { file: '.vscode/mcp.json', json: { servers: { brainos: { type: 'stdio', ...stdio('vscode') } } } },
    http_json: { mcpServers: { brainos: { type: 'http', url, headers: { Authorization: `Bearer ${tok}`, 'X-Brain-Agent': 'my-agent' } } } },
    generic_json: { mcpServers: { brainos: stdio('generic-agent') } },
  };
}
