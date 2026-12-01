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
