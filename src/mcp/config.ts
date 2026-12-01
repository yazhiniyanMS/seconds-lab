import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** Generate client configuration snippets. Nothing is written to client config files by this app. */
export function mcpConfigs(vaultRoot: string) {
  const entry = resolve(fileURLToPath(new URL('./stdio.ts', import.meta.url)));
  const node = process.execPath;
  const args = (agent: string) => [entry, '--vault', vaultRoot, '--agent', agent];
  const q = (s: string) => (/[\s"'$]/.test(s) ? `'${s.replace(/'/g, `'\\''`)}'` : s);
  return {
    entry, node,
    claude_code: {
      command: `claude mcp add brainos --scope user -- ${[node, ...args('claude-code')].map(q).join(' ')}`,
      note: 'Run once in a terminal. Verify with `claude mcp list` (should show brainos: connected).',
    },
    codex: {
      file: '~/.codex/config.toml',
      toml: `[mcp_servers.brainos]\ncommand = ${JSON.stringify(node)}\nargs = ${JSON.stringify(args('codex'))}\n`,
      note: 'Append to the file, then run `codex mcp list` to verify.',
    },
    generic_json: { mcpServers: { brainos: { command: node, args: args('generic-agent') } } },
  };
}
