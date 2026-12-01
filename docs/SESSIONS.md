# Sessions and handoffs

A **session** is an AI-independent work record (`projects/<p>/sessions/<time>-s_<id>.md`, `kind: session`):
objective, agent/provider/model, status (active/ended/abandoned), git HEAD at start and end, current state, and a
timestamped log of entries: progress, completed, decision, discovery, blocker, failed_attempt, question, assumption,
file, command, test, next, note. Agents append entries while working (`session_update`), so progress survives a crash
or context reset. `session_handoff` ends the session and writes a **handoff** generated from those entries (plus live
git state) — nothing is invented: empty sections say "none recorded". Ended sessions are immutable.

Handoffs (`kind: handoff`) are what `project_resume` returns to the next agent, together with status, open tasks,
decisions and git state. Sessions and handoffs are ordinary Markdown in the vault and sync like everything else.
Tools: session_start/get/update/handoff/list, project_handoff (one-shot handoff without a session), project_resume.

## Resume engine (`src/projects/resume.ts`)
"Resume X" (MCP `project_resume`, `brain resume`, Sessions screen):
1. **Resolve the project** from free text: exact slug/name, a mentioned name, or a small typo per word. If several
   projects match equally it reports them instead of guessing.
2. **Latest handoff** (full text plus parsed sections) and earlier handoffs.
3. **Stale-context findings**: commits and files changed since the handoff's commit, uncommitted changes, rewritten
   history, interrupted sessions (active and idle > 6 h), other active sessions, stale manuals, STATUS older than the
   latest activity, handoff older than 14 days, no handoff at all.
4. **Recommendations**, each with evidence (handoff path, `TASKS.md:line`, `git:sha`, session path) and priority:
   recover interrupted sessions → review commits since the handoff → blockers → handoff next actions (in order) →
   unfinished items → open tasks → regenerate stale manuals. Near-duplicates are merged. Nothing is invented: with no
   records the recommendation is to define an objective.
5. **Context package** (engineering preset) for the task, defaulting to the handoff's objective.

## Interrupted sessions
A session left active without a handoff (crash, usage limit, closed window) is flagged once idle for 6 hours.
`session_recover` / `brain session recover` closes it with status `interrupted` and writes a handoff from recorded
entries only, headed "Interrupted session — recovered handoff" with a warning that completion is unconfirmed.

## Verified cross-provider continuity (2026-12-01)
A session was recorded under agent `claude-code` through the CLI (simulated first agent). **Codex CLI 0.172.0** then
resumed with no other context through MCP: `project_resume` returned the recorded next action as the first
recommendation; Codex ran `session_start`/`session_update`/`session_handoff`; its handoff (agent codex, provider openai,
session id) was on disk and became the input to the next `brain resume`.

CLI: `brain session list | interrupted | show | start | log | end | recover`, `brain resume <project or phrase>`.
