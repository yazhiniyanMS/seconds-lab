# MCP security and permission model

## Trust boundaries
| Capability | Tools | Default |
|---|---|---|
| Read | search, get, retrieve, related, timeline, context, expand, graph, manuals, decisions, projects, goals, sessions (read) | allowed |
| Create | memory_save/observe/create/propose, memory_link | **propose** (queued for the user) |
| Modify | memory_update, project_update(_status), task_update, manual_propose_update | propose (task_update needs direct) |
| Delete/archive | memory_archive, memory_unlink | denied (`delete: true` / direct needed) |
| Sessions | session_start/update/handoff, project_handoff | allowed when the agent may write to the project (records, not facts) |

`system/permissions.yaml` sets these per agent: `read`, `include_sensitive`, `write: none|propose|direct`, `delete`,
`projects` (write scope) and `read_projects`. Agent identity is the `--agent` argument (stdio), `X-Brain-Agent` header
(HTTP) or the client's declared name.

## Data protection
* Privacy classes: `secret` never leaves via MCP; `sensitive` only with `include_sensitive: true` **and** the agent's
  permission; filtered in search, context, related, timeline and retrieve (tested).
* No filesystem access: paths are vault-relative, confined (`safeJoin`), and manual tools are restricted to their project.
* No shell or code execution anywhere in the tool surface; repository analysis only reads files.
* Request/response limits: zod length limits on every argument, ≤20 refs per retrieve, ≤50 entries per session update,
  1 MB HTTP bodies, 60,000-character responses, HTTP rate limit 240 requests/10 s, ≤32 HTTP sessions.
* HTTP: loopback only, separate bearer token (`~/.brainos/secrets/mcp-token`, 0600), Host and Origin validation.
* Audit: every call is logged per device with agent, tool, target and outcome; query text and memory content are not logged.

## AI source attribution
Writes accept `attribution {provider, model, session_id, origin, evidence[]}`, stored in the memory's provenance with the
agent name, timestamp and project. `origin` is one of user_provided, observed, imported, inferred, generated.
**inferred** and **generated** claims are always stored as `proposed` with confidence ≤ 0.6, even for agents with direct
write permission. Defaults: memory_save → user_provided, memory_observe → observed, memory_create → generated.

## Conflicting facts
`memory_create`/`memory_save` never overwrite. Near-identical memories (≥85% shingle similarity) return `duplicate_of`.
A conflicting active fact (same type and title/entity, different content) is preserved; the new claim is stored as
`proposed` with a `contradicts` link and a **supersede** proposal is queued: approving replaces the old fact (kept as
superseded history), rejecting archives the new claim (recoverable).

## Limitations
Agents run as your OS user; MCP limits what this server exposes, not what the agent process can otherwise do. The
permission file is plain YAML inside the vault — anyone with write access to the vault can change it. Audit logs are
not tamper-proof.
