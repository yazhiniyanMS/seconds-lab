# Knowledge graph

The graph is a **view over the vault**, not a separate store. Nodes are neurons (and document hubs such as
`PROJECT.md`, manuals, handoffs); edges are the relationships in RELATIONSHIPS.md. Nothing is drawn that is not
in the index, and nothing the UI does to the view (filters, layout, collapse) changes knowledge.
Only explicit edits (relationship create/change/delete, neuron edit/archive/restore) write files.

## Views ("brains")
All are filtered views of the same graph (`GraphQuery.scoped`):
* **Global**: the overview: the most connected, important and recent nodes, ranked by
  `1.5·log2(1+degree) + importance + 2·exp(−age/30d)`, capped by the node limit.
* **Project**: neurons in the project plus the project hub and directly linked outside nodes (people, shared concepts).
* **Person**: depth-2 neighbourhood of the person plus neurons that list them in `people`/`entity`.
* **Topic**: neurons whose topics or tags include the value, plus one hop.

## Exploration
Selecting a node shows its detail panel (content is fetched only then). Expansion loads direct neighbours
(`/api/graph/neighborhood`, depth 1) and records which node introduced them so **collapse** can remove exactly those.
**Focus** hides everything outside the selected node's depth-N neighbourhood. Depth 1–4 is available; larger depths
are only loaded on request and are always capped by the node limit.

## Filters
Type (neuron types + document kinds), relationship type (traversal), status, importance, confidence, provenance
source, project, person, tag, topic, date range (on `updated`). Filters combine with AND; values within one filter
combine with OR. Relationship visibility toggles hide edges client-side without reloading. Presets save filters +
view + layout + depth + hidden relationships.

## Discovery (src/graph/discovery.ts)
Every item is the result of a deterministic query and shows its evidence: highly connected, important, recently
updated, orphans, weakly connected clusters (union-find), people with shared projects, decisions ↔ active tasks,
**possible missing relationships** (an entity's name appears in a neuron's text without an edge; labelled
*suggestion*), and knowledge gaps (projects without decisions, unconnected goals, wikilinks to missing memories).
No model is used.

## Timeline (src/graph/timeline.ts)
Events derived from current records: created, updated, superseded, decision, milestone, link added, handoff.
Bucketed by day/week/month and filterable by date, kind and the current project view. Historical versions are not
turned into nodes; they remain in each neuron's history.
