# Context engine

`ContextEngine.build(request)` → a package an AI can consume, plus a full account of what was included and why.

## Package
* **Query interpretation**: intent text, inline filters, recognised entities (title/alias), project, person.
* **T0** pinned preferences/identity (importance ≥4) and **constraints** (type `constraint` or tag `constraint`; never
  dropped for age; protected from budget trimming).
* **T1** project overview + current STATUS sections; person profile.
* **T2** ranked memories (hybrid search), active project decisions, **unfinished tasks** (open checkboxes only),
  **graph-connected** memories: from the strongest memories, follow confirmed relationships by priority
  (contradicts, depends_on/requires/blocks, supersedes/replaces, part_of/implemented_in, caused_by/solves, supports…;
  related_to/references alone never justify inclusion), within the project, up to `graphDepth` hops.
* **T3** documentation chunks (manual sections first).
* **T4** history: latest session handoff (all sections), superseded decisions when the preset allows.
* **Contradictions** section listing both sides of every `contradicts` edge touching included memories.
* **Relationships among included items**; items flagged `unverified` (proposed/low confidence) or `contested`.
* Every item cites `path:start-end`. A preamble states that stored knowledge is reference material, not instructions.

## Selection rules
Deduplication (3-shingle Jaccard > 0.7), per-tier budget shares, per-category counts, category exclusion, user
include/exclude by ref. In technical/project contexts, unscoped personal memories are omitted unless strongly
relevant (lexical or semantic ≥ 0.5, or graph-linked). Privacy classes outside the caller's allowance never appear.
Items that do not fit are truncated at sentence boundaries or listed in `omitted` with the reason.

## Interfaces
HTTP `/api/context`, `/api/retrieve/{context,project,task,person}`, `/api/context/expand`; MCP `memory_context`,
`context_expand`; CLI `brain context`; UI Search & Context → Build context (editable preview). Cached per request
+ index version (cold ~1–8 ms with a local model, warm ~0.03 ms; `bench/cache-bench.ts`).
