# Graph API

Local HTTP API (token-authenticated, loopback only; see SECURITY.md). All graph queries return lightweight records,
never content. `filter` is URL-encoded JSON (`GraphFilter`, unknown keys dropped):
`{types, projects, people, topics, tags, rels, statuses, sources, minImportance, minConfidence, since, until, includeDocs}`.
Default statuses: `active, proposed`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/graph/overview?limit&edges&filter` | Default view (ranked top nodes + edges among them). `total` = neurons matching. |
| GET | `/api/graph/neighborhood?ref&depth&limit&edges&filter` | BFS from `ref`, depth clamped to 0–4, node limit, cycle-safe. Nodes carry `hop` and `via`. |
| GET | `/api/graph/scope?kind=project\|person\|topic&value&limit&filter` | Scoped brain; `center` is the hub node. |
| GET | `/api/graph/search?q` | `suggestions` (title/alias prefix, fast) and `results` (hybrid search mapped to graph nodes, with snippet and reasons). |
| GET | `/api/graph/node?ref` | Full detail for one node: neuron (all fields, relationships both directions with `editable`, manuals, project, history) or document (sections, sources, preview). |
| GET | `/api/graph/facets` | Counts for filter UI. |
| GET | `/api/graph/discovery?project&limit` | Evidence-based sections (see KNOWLEDGE_GRAPH.md). |
| GET | `/api/graph/timeline?since&until&project&kinds&bucket&limit` | Events + bucket counts. |
| POST | `/api/graph/edge` `{src, rel, dst, status?, note?}` | Create relationship (written to the source neuron). |
| PATCH | `/api/graph/edge` `{src, rel, dst, newRel?, status?, note?}` | Change type / confirm. Only `frontmatter` edges. |
| DELETE | `/api/graph/edge` `{src, rel, dst}` | Remove relationship. 404 if absent. |
| GET/PUT/DELETE | `/api/graph/state` | Device-local UI state (layout, filters, zoom, presets, pinned positions). DELETE keeps presets unless `?presets=drop`. |
| GET | `/api/archived` · POST `/api/restore {path}` | List / restore archived neurons. |

Limits: nodes default 300 (max 5000), edges default 3000 (max 30000), depth max 4. Errors: 400 validation,
404 not found, 409 conflict. Implementation: `src/graph/query.ts`, `detail.ts`, `discovery.ts`, `timeline.ts`, `state.ts`.

**Node** `{id, label, kind, type, project, importance, confidence, status, updated, degree, hop?, via?}`
**Edge** `{id: "src|rel|dst", src, dst, rel, status, origin, editable, created, note}`
