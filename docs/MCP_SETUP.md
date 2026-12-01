# Connecting AI clients (MCP)

Print ready-to-paste configuration for this machine (absolute paths filled in):

```bash
node bin/brain.js mcp config
```

The AI Connections screen shows the same snippets with copy buttons, the HTTP endpoint and token, connected clients
(from the audit log only) and the permission editor.

| Client | Transport | Status |
|---|---|---|
| **Codex CLI** | stdio | **verified end-to-end** (0.172.0): search, project_resume, attributed memory_create; result visible in the app |
| MCP TypeScript SDK client | stdio + Streamable HTTP | verified by automated tests |
| Claude Code | stdio / HTTP | config documented; **not verified here** (CLI installed but not logged in on this machine) |
| Claude Desktop, Cursor, VS Code | stdio | config formats documented; not tested here |

## Codex
Append the printed `[mcp_servers.brainos]` block to `~/.codex/config.toml`, then `codex mcp list`.
One-off without editing config (exactly how it was verified):
```bash
codex exec -c 'mcp_servers.brainos.command="/path/to/node"' -c 'mcp_servers.brainos.args=["/path/to/src/mcp/stdio.ts","--vault","/path/to/vault","--agent","codex"]' "Use brainos memory_search to find …"
```

## Claude Code
stdio: run the printed `claude mcp add brainos --scope user -- …` line; verify with `claude mcp list`.
HTTP (while `brain ui` or `brain mcp http` runs): the printed `claude mcp add --transport http …` line; get the token
with `brain mcp config --show-token` or "Reveal token" in AI Connections.

## Claude Desktop / Cursor / VS Code
Paste the printed JSON into `claude_desktop_config.json`, `.cursor/mcp.json` or `.vscode/mcp.json` and restart the client.

## Permissions
Edit in AI Connections or `system/permissions.yaml`, e.g.:
```yaml
default: { read: true, include_sensitive: false, write: propose, delete: false, projects: ['*'] }
agents:
  codex: { write: direct, projects: [atlas] }
  local-llama: { write: none }
```

## Recommended agent workflow
1. `project_resume` → latest handoff, status, open tasks, decisions, git state.
2. `memory_context` (preset `engineering`) for the task; `context_expand` / `memory_get` for details.
3. `session_start` → `session_update` (progress, decision, discovery, blocker, failed_attempt, file, test, next) while working.
4. Durable knowledge: `memory_create` with honest `attribution.origin`; never restate guesses as facts.
5. `session_handoff` at the end. The next agent (any provider) starts at step 1.

## Troubleshooting
| Symptom | Fix |
|---|---|
| Client shows brainos disconnected | Run the printed command manually; Node ≥ 24 must be the `command`; check the vault path exists. |
| `PERMISSION_DENIED` | Check the agent name the client sends (AI Connections → recent activity) and its entry in permissions. |
| Writes return `queued_for_review` | Default policy; approve in Memory Inbox or grant `write: direct` for that project. |
| HTTP 401 / 421 / 403 | Missing/wrong bearer token / non-loopback Host / foreign Origin. |
| HTTP 503 `MCP_HTTP_DISABLED` | Enable HTTP in AI Connections. |
| Node path changed after a Homebrew upgrade | Re-run `brain mcp config` and update the client. |
| Semantic results missing | Enable a local model (Settings → Semantic search); keyword search still works. |
