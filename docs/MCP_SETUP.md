# Connecting AI agents (MCP)

Generate exact commands for your machine (absolute paths filled in):

```bash
node bin/brain.js mcp config
```

**Claude Code:** run the printed `claude mcp add brainos --scope user -- …` line, then `claude mcp list`.
**Codex:** append the printed `[mcp_servers.brainos]` block to `~/.codex/config.toml`, then `codex mcp list`.
**Other clients / local agents:** use the printed JSON (`mcpServers.brainos` with `command` + `args`).

Each config passes `--agent <name>`; that name selects the agent's permissions in `system/permissions.yaml`:

```yaml
default: { read: true, include_sensitive: false, write: propose, delete: false, projects: ['*'] }
agents:
  claude-code: { write: direct, projects: [atlas] }   # trusted on one project
  local-llama: { write: none }                         # read-only
```

`write: propose` queues writes in the Memory Inbox for your review; `direct` saves immediately (with provenance and history).
Agents never receive `secret` memories; `sensitive` ones only if `include_sensitive: true` *and* the call asks for them.
The AI Connections screen lists an agent only after it has actually made a tool call. All calls are in `brain audit`.

Suggested agent workflow: `project_resume` → `memory_context` → work → `memory_save`/`memory_observe` → `project_handoff`.
