# Personal intelligence (Milestone 13)

Everything here is computed from records in the vault and shows its evidence. There is no generated prose and no
hidden model: a suggestion you cannot trace to a note, task, handoff or relationship is not shown.

## Today (`brain today`, Overview → Today, MCP `today_overview`)
* **Next actions** across active projects, from each project's resume (session-handoff blockers and next actions,
  unfinished work, open tasks in `TASKS.md`), ordered by priority, each with its reason and source.
* **Goal momentum**: for each active goal, related activity = memories linked to it (any relationship) plus changes in
  its project. *moving* ≤ 14 days since the last related change, *quiet* ≤ 45, *stalled* beyond.
* Pending reviews, interrupted agent sessions, recent changes, insights.

## Insights
| Kind | Rule |
|---|---|
| stalled_goal | goal with no related activity for 45+ days |
| recurring_problem | ≥ 3 problems sharing a tag, topic or project in 90 days |
| open_problem | problem older than 14 days with no `solves`/`caused_by` relationship |
| decision_without_rationale | decision with (almost) no content |
| review_backlog | proposals waiting more than 7 days |
| unconnected_lessons | ≥ 2 lessons with no relationships |

## Weekly review (`brain review`, Overview → Weekly review, automation `review.weekly`)
Writes `reviews/<year>-W<nn>.md` (ISO weeks, Monday–Sunday): decisions, lessons, completed tasks (from project
histories), handed-off sessions, problems and solutions, goal momentum, insights and suggested focus, each linked to its
source, plus an empty Notes section for you. Regenerating updates an untouched review; once you edit it, it is never
overwritten. `--dry-run` prints without writing; `--week 2026-11-24` picks another week. Example automation:
`- { name: friday-review, at: "17:00", run: review.weekly }`.

## Not done
No notifications outside the app (the macOS app shows the next-action count); no calendar integration; no LLM-written
summaries (deliberately — see D25 for how model output is constrained elsewhere).
