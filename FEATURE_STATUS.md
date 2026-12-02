# Feature status (2026-12-02)

Legend: ✅ implemented and tested · 🟡 implemented, limited (see note) · ❌ not implemented. “Tested” = automated test and/or driven in the running UI.

| Module | Create | Read | Edit | Archive / restore | Delete | Link | History | Notes |
|---|---|---|---|---|---|---|---|---|
| Memories | ✅ `/new`, capture, global menu | ✅ | ✅ (project, tags, privacy, confidence) | ✅ restore in Knowledge → Archived | 🟡 archive = delete (restorable); no permanent delete by design | ✅ relationship explorer | ✅ versions | origin filter (manual / AI / agent / captured) |
| Goals | ✅ | ✅ | ✅ | ✅ | 🟡 archive | ✅ milestones (`part_of`), tasks (`[goal:id]`) | ✅ progress log + versions | progress = done milestones / milestones; none → no percentage |
| Milestones | ✅ (goal or project) | ✅ | 🟡 done toggle only | ✅ | 🟡 | ✅ | — | |
| People | ✅ | ✅ | ✅ | ✅ | 🟡 archive | ✅ memories link to a person; “New memory about…” | ✅ interactions log + versions | linked projects: via project field only |
| Health | ✅ observation / appointment / medication / document / note | ✅ chronological | ✅ | ✅ | 🟡 archive | via memory links | ✅ versions | private by default (`sensitive`), excluded from AI/agents; export JSON; never interpreted. Document records hold text/notes — no file attachments yet |
| Learning | ✅ | ✅ | ✅ status quick-change | ✅ | 🟡 | ✅ | ✅ | questions/review via log |
| Research | ✅ | ✅ | ✅ | ✅ | 🟡 | source link, project | ✅ | “Propose memories with AI” |
| Projects | ✅ dialog | ✅ tabs | ✅ status | remove (archive) with typed confirm | ✅ | decisions/memories/milestones/documents via Actions | ✅ | |
| Tasks | ✅ | ✅ | ✅ text, due, priority, dependency, goal | reopen ✅ | ✅ remove | goal | project HISTORY.md | dependency is informational (`[after:…]`), does not block |
| Documents | ✅ `docDialog` (never overwrites) | ✅ preview | ✅ | ✅ archive | 🟡 | — | — | export via copy; no multi-format import beyond md/txt/json/csv |
| Sessions | ✅ | ✅ | ✅ checkpoints | end/recover | — | project | ✅ | |
| Assistant (AI) | — | ✅ | — | — | — | — | audit log | see AI_INTEGRATION_STATUS.md |

**Global Create** (toolbar “New”, ⇧⌘O): memory, task, goal, project, person, health record, learning item, research note, document, session, quick capture. Inside a project, tasks/sessions/memories default to that project.

**Persistence.** All of the above are neurons/Markdown files in the vault (same schema, provenance, history, privacy, sync, backup as every memory). Verified by `test/records.test.ts` including a close/reopen of the vault.

**Cross-device.** Records are ordinary neurons, so the existing encrypted sync and the Android client carry them unchanged. The phone app does not yet have screens for goals/people/health; it sees them as files. Sync conflict handling is the existing one (conflict copies, never silent overwrite).

**Not implemented:** permanent delete of archived items, file attachments for health documents, true task dependencies (blocking), recurring tasks, per-record sharing controls beyond privacy levels, project-level “people” links.
