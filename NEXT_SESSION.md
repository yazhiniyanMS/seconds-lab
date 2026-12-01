# Next session

## Current objective
**Milestone 6 — Universal AI memory bridge (production MCP).**

## Current status
M1–M5 complete and verified (STATUS.md). MCP today (`src/mcp/server.ts`): stdio server, 22 tools, per-agent
permissions (`system/permissions.yaml`), audit log, tested end-to-end with the official SDK client in a subprocess.
Not yet: HTTP transport, session tools, timeline/related/consolidate tools, structured source attribution
(provider/model/session/origin/evidence), conflict-safe creates, real third-party client verification.

## Last completed step
Milestone 5 committed and pushed; 134/134 tests.

## Immediate next actions
1. Tool surface per the M6 spec: memory_retrieve, memory_related, memory_timeline, memory_create (alias of save with
   attribution), memory_unlink, memory_consolidate (proposal), project_get/search/manual_search/manual_get/update_status,
   session_start/get/update/handoff/list (session records in `projects/<p>/sessions/` with incremental updates).
2. Attribution on every write: agent, provider, model, session id, origin (user_provided|inferred|generated),
   confidence, evidence refs → stored in provenance; speculative origins forced to `proposed`.
3. Conflict handling on create/update: detect duplicates/conflicts (inbox.findConflicts / findDuplicates); never
   overwrite — record both (temporal `valid_to`/`supersedes` only when explicitly a correction) and propose resolution.
4. Streamable HTTP transport (SDK) on 127.0.0.1 with bearer token, Origin/Host checks, size and rate limits.
5. Limits: response size, pagination everywhere, request size; capability groups (read/create/modify/archive/project/session).
6. Verify with a real client without changing the owner's global config: `claude -p … --mcp-config <temp.json>`
   (Claude Code CLI); record exactly what was verified.
7. AI Connections UI: server status, transports, tools by capability, permission editor, recent activity, copy buttons.

## Relevant files
`src/mcp/server.ts`, `src/mcp/stdio.ts`, `src/mcp/config.ts`, `src/security/permissions.ts`, `src/security/audit.ts`,
`src/projects/handoff.ts`, `src/inbox/inbox.ts`, `src/api/server.ts`, `src/ui/index.html` (V.ai), `test/mcp.test.ts`.

## Important decisions (do not reverse unknowingly)
D6 agent writes default to propose; D12 relationships live on the source neuron; D14–D17 retrieval; D19 git read-only
validation. MCP must use the canonical Brain (no second store).

## Commands
```bash
npm test
```
```bash
npm run typecheck
```
```bash
node bin/brain.js mcp config
```

## Owner input required
None (owner authorised continuing all milestones and pushing to github.com/yazhiniyanMS/seconds-lab).
