# Functionality audit (2026-12-02)

**Method.** (1) Read every view, endpoint and service. (2) A scripted sweep of 32 routes in the running UI inventoried 297 visible buttons/links and flagged any with no handler (heuristic: `onclick`, form submit, `href`, copy delegation; one false positive, `#radd2`, which binds via `addEventListener`). (3) Drove the new flows end-to-end in the running UI (create → validate → persist → read back through the API). It is **not** a click-through of all 297 controls: destructive/side-effect controls were verified by code and by API tests, not by clicking each one.

## Findings before this work (classification: F full · P partial · U UI only · B broken · M missing)
| Area | Finding | Class |
|---|---|---|
| Memories | Create/edit/archive/link/history existed. No restore UI, no origin filter, no archived list. | P |
| **Goals** | Read-only table of `goal`/`milestone` neurons. No create, edit, milestones, progress, tasks, completion. | M |
| **People** | Read-only list. No create, edit, notes, interactions, links. | M |
| **Health** | The “Health” screen was *memory-system diagnostics* (broken links, duplicates), **not personal health**. No health records at all. | M |
| Learning, Research | Did not exist. | M |
| Tasks | Add + check only; no edit, delete, priority, due date, dependency, goal link. Single-line checkbox in `TASKS.md`. | P |
| Projects | Create, status, add task, import, remove existed. No milestone/decision/memory/document create entry points. | P |
| Documents | Edit/rename/archive existed; **no create** (new file), no export. | P |
| Sessions | Start/checkpoint/end/compare added earlier today; OK. | F |
| **AI** | Only a local extractor (Ollama) behind “Process inbox”. No provider management, no assistant, no way to connect Anthropic/OpenAI/LM Studio. “AI Connections” is about *MCP clients*, not providers. | M |
| Global create | None. | M |
| Automatic capture | Only manual “Process inbox/raw”, phone/extension arrival. No configurable source. | P |
| Memory center | Inbox + Knowledge list; no origin/duplicates/conflicts unified view. | P |

## After this work — see FEATURE_STATUS.md for the per-module matrix and what remains.
Not changed because they already worked: Search, Graph, Sync & Devices, AI Connections (MCP), Settings, Manuals, Activity, Import, Quick Capture.
