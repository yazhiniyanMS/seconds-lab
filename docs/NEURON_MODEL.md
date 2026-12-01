# Neuron model

A neuron is one atomic memory stored as one Markdown file with YAML frontmatter. The file is the source of truth;
the SQLite index is derived. Schema: `src/neurons/schema.ts`.

| Field | Type | Notes |
|---|---|---|
| `id` | `n_` + 20 chars | Time-sortable, stable forever. Never reused. |
| `type` | identifier | Open set. Built-ins: person, project, organization, place, goal, event, decision, fact, observation, preference, idea, concept, task, problem, solution, lesson, technical, relationship, resource, meeting, milestone, identity. |
| `title` | string ≤ 300 | One specific claim or name. |
| `aliases` | string[] | Alternate names / abbreviations / spellings. Used by search entity detection and graph suggestions (2-char aliases allowed, e.g. `ML`). Added in M3. |
| `entity`, `project`, `people`, `topics`, `tags` | | Scoping and grouping. `project` must exist. |
| `status` | active · proposed · superseded · archived · expired | Proposed = unconfirmed (AI or rule). Superseded keeps history visible. |
| `confidence` | 0..1 | Defaults: user 0.95, others 0.6. |
| `importance` | 1..5 | Drives ranking and graph emphasis. |
| `priority` | −2..2 | Explicit user boost. |
| `privacy` | public · normal · sensitive · secret | Sensitive/secret excluded from default retrieval. |
| `created`, `updated`, `valid_from`, `valid_to`, `expires` | ISO dates | Temporal validity. |
| `source`, `source_ref` | | Where it came from (file:line, URL, conversation). |
| `superseded_by` | id | Creates a `supersedes` edge from the successor. |
| `provenance` | list of `{by, agent, at, via}` | Append-only; every edit adds an entry. |
| `links` | list of `{rel, to, status, created, note}` | Typed relationships; see RELATIONSHIPS.md. |
| body | Markdown | The memory content. `[[wikilinks]]` become `references` edges. |

Files live in `brain/<type folder>/` or, when project-scoped, `projects/<slug>/memory/<type>/`, named `<slug>--<id8>.md`.
Edits snapshot the previous file to `system/history/<id>/<timestamp>.md`. Archive moves the file to
`archive/deleted/<timestamp>/<original path>`; restore moves it back (`NeuronStore.restore`).
