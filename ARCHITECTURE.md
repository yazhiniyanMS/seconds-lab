# Architecture

## Principle
The vault (files) is the only source of truth. Everything else — SQLite index, FTS, embeddings, caches — is
derived, per-device, disposable, and rebuilt with `brain index rebuild`.

```
            ┌────────── clients ──────────┐
 CLI (src/cli)   Desktop UI (src/ui)   MCP agents (src/mcp, stdio)
      │                │ HTTP+token (src/api)   │ permission-scoped
      └────────────────┴──────────┬─────────────┘
                           Brain (src/brain.ts)  ← composition root
   ┌────────┬──────────┬──────────┼──────────┬──────────┬────────┐
 Vault   NeuronStore  Indexer   Search    Context    Projects  Inbox/Health/Sync/Backup
 (files)  (files)     (→SQLite) (hybrid)  (tiers)    (git ro)
   │                     │
 BrainVault/ (synced)  ~/.brainos/indexes/<vault_id>/index.db (device-local, never synced)
```

## Modules
| Path | Responsibility |
|---|---|
| `src/core` | errors, ids (time-sortable), atomic writes + crash recovery, frontmatter, path confinement, text utils |
| `src/vault` | vault create/open/layout, synced settings, device-local home (`~/.brainos` or `BRAINOS_HOME`) |
| `src/index` | SQLite schema + migrations (`PRAGMA user_version`), incremental indexer, section splitting, link resolution |
| `src/neurons` | neuron schema/validation, file store (history snapshots, links, supersede, soft-delete), graph queries |
| `src/search` | hybrid ranking; optional local embeddings (`ollama`) with per-model cache |
| `src/context` | tiered budgeted context assembly |
| `src/projects` | projects, tasks, status, handoffs, read-only git, evidence-based manual generator + freshness |
| `src/graph` | graph query layer (filters, bounded BFS, scoped brains, suggestions, facets, cached degrees), node detail, discovery, timeline, device-local graph state |
| `src/ui` | `index.html` (app shell), `graph-core.js` (pure model/layouts, unit-tested), `graph.js` (canvas renderer + panels), `graph.css` |
| `src/inbox` | proposals (review queue), rule extraction, duplicate/conflict detection, consolidation |
| `src/health` | read-only memory health report |
| `src/sync` | conflict detection/resolution (Syncthing/Dropbox/iCloud/Nextcloud patterns, duplicate ids), sync status, watcher |
| `src/backup` | tar.gz + SHA-256 manifest backup, verified restore, JSONL export |
| `src/security` | per-agent capabilities, privacy visibility, audit log |
| `src/mcp` | MCP server (official SDK 1.32, `registerTool`, zod schemas), stdio entry, client config generation |
| `src/api` | loopback HTTP API + UI host |

## Data model
**Neuron file** (`brain/<type-folder>/…` or `projects/<slug>/memory/<type>/…`, name `<slug>--<id8>.md`):
frontmatter `id, type, title, entity, project, people, topics, tags, status, confidence, importance, priority, privacy,
created, updated, valid_from, valid_to, expires, source, source_ref, superseded_by, provenance[], links[{rel,to,status,note}]`,
body = content. Types and relations are open identifiers; built-ins in `src/neurons/schema.ts`.

**Documents**: any other Markdown file. Indexed per H1–H3 section (`doc:<path>#<anchor>`) so retrieval returns sections,
not whole files. Kinds from path/frontmatter: `project`, `manual`, `handoff`, `proposal`, `note`.

**Edges**: from frontmatter `links`, `superseded_by`, `people`, `[[wikilinks]]`, and relative `.md` links. Targets
(id, title, path, file stem) are resolved after each index pass; unresolved targets surface in health.

## Ranking (src/search/search.ts)
_Superseded by docs/RETRIEVAL_ARCHITECTURE.md (Milestone 4); summary kept for history._
Candidates = FTS5 BM25 matches (title ×5, tags ×2, body ×1, porter stemming) ∪ semantic top-100 (if enabled)
∪ entity neurons named in the query.

```
score = penalty × ( 0.45·lexical + 0.25·semantic + 0.15·entity + 0.10·graph + 0.10·importance
                  + 0.05·recency + 0.05·confidence + 0.03·source + 0.05·priority )
lexical   = 0.6·bm25/max_bm25 + 0.4·query-term coverage
semantic  = clamp((cosine − 0.25)/0.55)              (0 when disabled — reported as such)
graph     = 1/(1+hops) from scoped project/person/entities (≤2 hops, confirmed edges only)
recency   = exp(−age_days/180);  source: user 1, import .8, agent .6, rule .5
penalty   = ×0.4 superseded, ×0.6 proposed, ×0.5 expired/out of validity, ×1.15 in-scope project
```
**Relevance gate**: an item must have lexical or semantic (≥0.35) or entity relevance; in multi-term queries a
single-term hit must also be among the strongest BM25 matches. Project scope excludes other projects' items
unless graph-linked. Weights are vault settings (`system/settings.yaml`).

## Context engine (src/context/context.ts)
T0 pinned preferences/identity (importance ≥4) · T1 project overview + STATUS / person profile · T2 ranked neurons
+ active project decisions + open tasks · T3 doc/manual sections · T4 handoffs and superseded history.
Each tier capped at `perTier[t]×budget`; items deduplicated (3-shingle Jaccard > 0.7); oversize items truncated
at sentence boundaries with ref for `memory_get`; after rendering, lowest-value items are dropped until the
package is ≤ budget (hard guarantee, tested). Token counts are estimates (max(chars/4, words×1.3)).

## Concurrency and durability
Atomic temp-file + fsync + rename writes; stale temp files removed on open. Neuron updates snapshot the prior
version to `system/history/<id>/`. Optimistic concurrency via `expected_updated`. SQLite in WAL mode; the
index is re-scanned incrementally (mtime+size, then SHA-256) on open, by the watcher, and before each MCP call.

## Knowledge graph
See docs/KNOWLEDGE_GRAPH.md, GRAPH_API.md, GRAPH_RENDERING.md, GRAPH_INTERACTIONS.md, PERFORMANCE.md, ACCESSIBILITY.md,
NEURON_MODEL.md and RELATIONSHIPS.md.

## Retrieval & context
See docs/RETRIEVAL_ARCHITECTURE.md, SEMANTIC_SEARCH.md, EMBEDDING_MODELS.md, INDEXING.md, CHUNKING.md, CONTEXT_ENGINE.md,
CONTEXT_BUDGETS.md, RETRIEVAL_EVALUATION.md.

## Project intelligence
See docs/PROJECT_INTELLIGENCE.md (`src/projects/analyze.ts`, `generators.ts`, `lifecycle.ts`, `manuals.ts`, `git.ts`, `src/index/pdf.ts`).

## MCP
See docs/MCP_ARCHITECTURE.md, MCP_TOOLS.md, MCP_SECURITY.md, MCP_SETUP.md, SESSIONS.md.
