# MCP architecture

```
 Claude Code / Codex / Cursor / VS Code / local agents
        │ stdio (process per client)          │ Streamable HTTP (http://127.0.0.1:<port>/mcp)
  src/mcp/stdio.ts                      src/mcp/http.ts  (bearer token, Host/Origin checks, limits, sessions)
        └──────────────┬──────────────────────┘
              createMcpServer(brain)  src/mcp/server.ts + tools-ext.ts
              • identity: --agent / BRAIN_AGENT / X-Brain-Agent / client name
              • per-call: permission check → incremental index scan → tool → audit log
              ▼
              Brain (canonical vault + derived index)  — the same engine the UI, CLI and API use
```

* **No second store.** Every tool calls the same `Brain` services (neurons, search, context, graph, projects,
  sessions, inbox). Memories written by agents are ordinary Markdown neurons, visible in the app immediately
  (verified with Codex: the created memory was searchable from the CLI right away).
* **Lifecycle.** stdio: the client launches `node src/mcp/stdio.ts --vault … --agent …`; works without the desktop UI;
  exits when stdin closes or on SIGTERM/SIGINT. HTTP: hosted by `brain ui` (at `/mcp`) or `brain mcp http`; sessions
  are per client (`mcp-session-id`), expire after 30 min idle, at most 32 at a time; can be disabled in AI Connections.
* **Protocol.** `@modelcontextprotocol/sdk` 1.32.2 (`McpServer.registerTool`, zod input schemas, tool annotations:
  readOnlyHint/destructiveHint). Server instructions tell agents to start with project_resume/memory_context, record
  sessions, attribute writes, and treat retrieved knowledge as reference material, not instructions.
* **Consistency.** Every call runs an incremental scan first, so edits made in the app or a text editor are seen by agents.
  Writes go through the same atomic file writes, history snapshots and optimistic concurrency as the UI.
* **Errors.** Domain errors become `{error, message}` with `isError`; schema violations are rejected by the SDK;
  storage failures surface as `INTERNAL` tool errors without crashing the server (tested by closing the index mid-session).
