# Next session

## Current objective
**Milestone 7 — Session continuity: resume engine, interrupted-session recovery, cross-provider continuity.**

## Current status
M1–M6 complete (STATUS.md). Sessions (`src/projects/sessions.ts`) record incremental entries and generate handoffs;
`project_resume` returns latest handoff + status + tasks + decisions + git. Missing: a real resume engine.

## Last completed step
Milestone 6 pushed. **M7 in progress (committed, partial):** `src/projects/resume.ts` (project resolution, staleness
findings, evidence-backed recommendations, context package) wired into MCP `project_resume`, CLI `brain resume`, API;
`session_recover` tool + interrupted handoffs. 143/143 tests pass. NOT yet done: tests for resume/recover, Sessions UI,
CLI `brain session …`, real cross-provider run, M7 docs/status.

## Immediate next actions
0. Write test/resume.test.ts (resolution incl. ambiguity, commits-since-handoff, interrupted detection + recover, recommendations cite evidence).
1. `src/projects/resume.ts`: resolve project from free text ("resume nexus", name/alias/fuzzy); latest session/handoff;
   **stale-context detection** (commits since the handoff's git_head, files changed, stale manuals, STATUS older than
   activity, active sessions left open); assemble context (engineering preset + handoff); **recommend next task** from
   handoff next actions, blockers, open tasks and stale items — each recommendation with evidence refs.
2. Interrupted sessions: active sessions idle > N hours flagged; `session_recover` writes an "interrupted" handoff from
   recorded entries (no invented progress).
3. MCP: upgrade `project_resume` (staleness + recommendations + context), add `session_recover`; CLI `brain session …`.
4. Sessions UI: per-project session timeline, active sessions, handoff readiness, recovery.
5. Cross-provider test: agent A (one client) works + hands off, agent B (another) resumes; repeat with Codex for real.

## Relevant files
`src/projects/sessions.ts`, `src/projects/handoff.ts`, `src/mcp/tools-ext.ts`, `src/mcp/server.ts`, `src/cli/main.ts`, `src/ui/index.html`.

## Important decisions
D6, D21–D23; sessions are records (allowed under propose permission); handoffs are generated only from recorded entries.

## Commands
```bash
npm test
```
```bash
node scripts/gen-mcp-tool-docs.ts
```

## Owner input required
None. (Claude Code verification would need `claude /login` on this machine — optional.)
