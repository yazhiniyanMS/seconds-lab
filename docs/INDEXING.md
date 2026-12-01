# Indexing

Source files are never modified by indexing. Layers (all derived, device-local, rebuildable):

| Layer | Where | Contents |
|---|---|---|
| Original source | vault (`*.md`, `*.txt`) | user/AI-authored files; imported originals preserved in `archive/imported/` |
| Extracted text | `docs.content`, `neurons.content` | body without frontmatter; HTML comments blanked (authoring notes) |
| Indexed representation | `docs` chunks + `fts` + `fts_rows` + `edges` | chunks with path, lines, hierarchy, hash; FTS rows mapped to files |
| Embeddings | `embeddings` | per (ref, model), hash of the embedded text |
| Derived summaries | — | none stored; context uses extractive truncation |

* **Change detection**: on open, by the watcher, and before every MCP call: mtime+size, then SHA-256 of the file.
  Unchanged files are skipped (no-op rescan of 25k files: 125 ms).
* **Incremental updates**: a changed file's rows are deleted by path (FTS via `fts_rows`) and re-inserted in one
  transaction; only that file's edges plus currently unresolved edges are re-resolved (single edit ~9 ms at any size).
* **Invalidation**: search/context/degree caches key on the index version (file count + last indexed time + vector count).
* **Recovery**: interrupted atomic writes are cleaned up on open; index migrations that change derived layout clear
  and rebuild derived data automatically (v3, v4); `brain index rebuild` deletes and rebuilds the whole index.
* **Background/progress**: file indexing is fast enough to run inline (≈0.37 ms/file); embedding runs as a background
  job with progress (see SEMANTIC_SEARCH.md).
* **Supported types**: Markdown and plain text. **PDF text extraction is not implemented** (no extractor available
  without adding a dependency); PDFs in `attachments/` are stored but not searchable. Planned for Milestone 5/10.
