# Memory pipelines (2026-12-02)

Three ways a memory comes to exist; all end in the same schema with provenance, and anything not typed by you waits for review.

**A. Manual** — `/new`, Quick Capture (→ Inbox), global Create, “New memory about <person>”, “Add a decision/memory” inside a project (pre-filled project/link). Validated (title, type, ranges), saved as a neuron, indexed.

**B. Automatic capture** — controlled, off by default. Sources that exist: files in `inbox/raw` (Process in Memory Inbox or the `inbox.raw` automation), phone captures (typed proposals), browser extension, imports (JSON/CSV rows → proposals), and — if enabled under Assistant → Providers — *session end* (the ended session is sent to the default provider and proposals are created). Nothing is collected from other apps.

**C. AI-generated** — Assistant → Propose memories (text / memory / session / answer).

Pipeline for B and C: capture → extract (rules or model; model output must be JSON with an exact supporting quote, else dropped) → normalize (type identifier, title ≤ 300, confidence 0..1) → duplicate check (shingle similarity) → conflict check (same type+entity, different content) → proposal (Inbox, with reason, evidence, confidence, provenance incl. provider/model) → **you** approve / edit / reject (merge and supersede proposals exist) → neuron written + indexed + links. Entity resolution is limited to the existing alias/entity matching in search; there is no separate “classify” model beyond the type the extractor returns. Importance scoring is the default (3) unless the proposal sets it.

Memory center = Knowledge → Memories (filters: type, tag, project, status incl. Archived with Restore, origin manual/AI/agent/captured) + Memory Inbox (proposals, duplicates and conflicts shown per item, batch approve/reject with safeguards).
