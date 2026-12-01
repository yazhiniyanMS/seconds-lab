# Chunking

`src/index/chunker.ts`. Neurons are atomic and never chunked; documents are.

1. Split into **blocks**: heading, fenced code (```/~~~, kept whole including blank lines), table, list (with
   continuation lines), blockquote, paragraph.
2. **Sections** start at H1–H4 headings; H5/H6 stay inside their parent. Each chunk keeps its heading path
   (`hierarchy`, e.g. `Manual › Configure › Database`).
3. Sections longer than **1,500 chars** split at block boundaries; a single larger block (e.g. a long code listing)
   stays whole. Pieces shorter than **200 chars** at the end merge into the previous piece — no isolated sentences.
4. Every chunk stores: chunk id (`doc:<path>#<anchor>`), document path, kind, project, title, section heading,
   hierarchy, **start/end line in the original file** (frontmatter included in the count), content hash.

Retrieval shows `path:start-end`; `context_expand` / `/api/context/expand` returns a chunk with its neighbours
(`surrounding: n`) when more context is needed. Tests: `test/chunker.test.ts`.
