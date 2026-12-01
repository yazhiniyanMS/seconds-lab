# Retrieval architecture

`src/search/search.ts` (ranking), `src/search/query.ts` (syntax), `src/search/embeddings.ts` (semantic),
`src/context/context.ts` (assembly). One index serves humans (UI/CLI search) and AI (MCP/context API).

## Pipeline
1. **Parse** the query (`parseQuery`): free text, `"phrases"`, `prefix*`, `-excludes`, and `key:value` filters
   (project, type, kind, person, tag, topic, source, status, since, until, is). Unknown `key:` tokens are literal text.
2. **Candidate retrievers** (each can be disabled: `disable: ['lexical'|'semantic'|'entity'|'graph']`, or `mode`):
   * *lexical*: SQLite FTS5 BM25 (porter stemming; column weights title 5, tags/aliases 2, body 1). Every user token
     is quoted, so hostile input cannot inject FTS syntax (tested).
   * *semantic*: local embeddings, brute-force cosine over an in-memory matrix. A candidate must exceed the model's
     calibrated **floor** and be within **0.12** of the query's best match.
   * *entity/alias*: titles (≥3 chars) or aliases (≥2 chars) of people/projects/organisations/places/concepts named
     in the query; their **direct neighbours** become candidates too (relationship traversal, ≤20).
3. **Filter**: privacy, kinds/types, status (archived/proposed/superseded only on request), dates, tags, topics,
   source, project scope (other projects' knowledge excluded unless graph-linked), person, excludes.
4. **Relevance gate**: a hit needs lexical, semantic, entity or relationship support. In multi-term queries a weak
   single-term match needs corroboration; queries of ≥4 terms matching <30% of terms need semantic/entity/title support.
5. **Rank** (weights in `system/settings.yaml → ranking`):

```
score = penalty × ( 0.45·lexical + 0.35·semantic + 0.15·title + 0.15·entity + 0.05·alias + 0.10·graph
                  + 0.10·importance + 0.05·recency + 0.05·confidence + 0.03·source + 0.05·priority )
lexical    = (0.6·bm25/max + 0.4·coverage) · (0.5 + 0.5·coverage)    coverage = share of query terms present
semantic   = clamp((cos − floor)/(high − floor))                       per-model calibration
title      = 1 exact/contained phrase, 0.6 all terms in title
graph      = 1/(1+hops) from named entities / scoped project (≤2 hops, confirmed edges)
recency    = 0.5^(age/half-life); half-life 45 d for tasks/observations/events/handoffs, 180 d otherwise;
             durable types (decision, preference, constraint, concept, lesson, technical, person, project, goal,
             procedure, manuals) never drop below 0.8 — old architectural decisions stay discoverable
penalty    = ×0.4 superseded, ×0.6 proposed, ×0.3 archived, ×0.5 expired/out of validity, ×1.15 in scoped project
```
6. **Annotate**: snippet with highlight ranges, reasons (`why`), source lines for document chunks, `unconfirmed`
   (proposed or confidence < 0.6), and `conflicts` (explicit `contradicts` edges — both sides are returned, never one chosen).
7. **Page** (`limit`, `offset`, `total`) and **cache** (keyed by query + options + index version + vector count; cleared
   at 300 entries; results computed while the semantic retriever failed are not cached).

## Failure behaviour
If the embedding runtime is down, search returns keyword/entity results with `semantic: "error"` and the message;
nothing else fails (tested). With no model configured, `semantic: "disabled"` is reported; it is never implied.

## APIs
HTTP `/api/search` (+`mode`, `offset`, `superseded`, `proposed`), `/api/retrieve/{memories,documents,semantic,manual-sections}`
(GET), `/api/retrieve/{context,project,task,person,expand}` (POST), `/api/context`, `/api/context/expand`,
`/api/context/presets` (save). MCP: `memory_search` (syntax, mode, paging, conflicts, source lines), `memory_context`
(all budget controls), `context_expand`. CLI: `brain search --mode --page`, `brain context …`.
