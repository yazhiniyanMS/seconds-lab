# Project intelligence

## Safety model
* The repository is **read only**. Files are read with size limits; nothing is executed, built, installed or
  written (an import test verifies a `postinstall` booby-trap never runs and `git status` stays clean).
* Git access goes through an allow-list with per-subcommand argument validation (`src/projects/git.ts`): listing
  forms of `branch`/`tag`/`remote`, plus `log`, `show`, `diff`, `status`, `rev-parse`, `rev-list`, `ls-files`, `describe`;
  `--output`, `--exec`, `-c` and similar are rejected.
* `.env.example` contributes variable **names** only; values are never copied into the vault.

## Analysis (`src/projects/analyze.ts`)
Line-based parsers for TypeScript/JavaScript, Python, Rust, Go and Swift (other languages: file/line counts only):
exported/public and private symbols with kind, line and declaration; imports with line; internal import
resolution (relative TS/JS incl. `.js`→`.ts`, Python relative and package modules, Rust `mod`/`crate::`).
File roles: source, entry, test, config, docs. Components: top-level directories (second level under
src/, packages/, apps/, crates/, lib/, internal/, cmd/, pkg/). Stored in derived tables
`code_files`, `code_symbols`, `code_imports`, `code_analysis` (index migration v5); re-run with `brain project reindex`.
Limitations: no type resolution, no macro expansion, dynamic imports only when literal, Go/Swift symbols only at line
start, files over 400 KB and binaries skipped. This repository (124 files) analyses in ~95 ms.

## Manuals (`src/projects/generators.ts`)
| Generator | File | Evidence |
|---|---|---|
| overview | `manuals/repository-overview.md` | file listing, README, manifests, recent commits |
| architecture | `manuals/architecture.md` | components, languages, exported symbols, component dependency graph (Mermaid) from resolved imports, fan-in, entry points, external modules actually imported |
| api | `manuals/api-surface.md` | exported/public symbols with `file:line` and declaration (private omitted) |
| development | `manuals/development.md` | npm scripts, Make/just targets, Cargo/Go/pyproject commands, tooling, engines, tests, CI jobs, env variable names, config and container files |
| history | `manuals/history.md` | git log (≤300 commits): activity by month, changes by component, tags, sessions↔commits (handoffs record `git_head`) |

Every claim cites `path:line` (tested: all citations point at existing lines). Frontmatter stores each cited file's
SHA-256 (`sources`), `verified_head`, `last_verified`, `body_hash`.

## Freshness and git intelligence
`manualFreshness` re-hashes cited files (`git:HEAD` for history): **stale** when a cited file changed or disappeared;
also reports `commits_since` verification and `repo_changed_files` (`git diff --name-only verified_head..HEAD`).
**user-edited** when the body differs from what was generated. Regeneration keeps the previous version under
`system/history/manuals/<slug>/` and, for user-edited manuals, creates a Memory Inbox proposal instead of overwriting.

## Lifecycle
`brain project import <repo>` (name/description from package.json/Cargo.toml/pyproject/README, `repo_url` from
`origin` with credentials stripped, stack from analysis, all manuals) · `brain project reindex <slug>` ·
`brain project remove <slug> --yes` (moves the project folder to archive/deleted; repository untouched) ·
`brain manual generate <slug> [--only …] [--reanalyze]` · `brain manual freshness` · `brain code <slug> [symbol]`.
UI: Projects → Import a repository; project page shows manual freshness, code analysis, symbol search,
Re-analyse & regenerate, Remove. API: `/api/projects/import`, `/api/project/:slug/{reindex,remove,code,manual}`.

## PDFs (`src/index/pdf.ts`)
PDFs anywhere in the vault (including attachments/) are indexed as `document` items from derived text; originals are
never modified. Best-effort, dependency-free: uncompressed and Flate streams, Tj/TJ/'/" operators, escapes.
No CMap/ToUnicode (CID-font PDFs yield no text), no OCR, no encrypted PDFs — such files are indexed with a note.
