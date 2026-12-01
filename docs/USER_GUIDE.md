# User guide

```bash
node bin/brain.js help
```
prints every command. Common flows:

* **Capture:** `brain memory add --type decision --title "…" --content "…" --project atlas --importance 4`
* **Import notes:** `brain import notes/*.md` → `brain inbox process` → review in UI (Memory Inbox) or `brain inbox approve <id>`.
* **Find:** `brain search "thumbnail cache"`; add `--project atlas`, `--kind manual`, `--type decision`, `--json`.
* **Give an AI context:** `brain context atlas --task "fix cache eviction" --preset engineering` (stdout = package, stderr = what/why).
* **Projects:** `brain project create atlas --repo ~/code/atlas`; `brain manual generate atlas`; `brain project status atlas`.
* **Handoff/resume:** `brain handoff atlas --objective "…" --unfinished "…" --next "…"`; `brain resume atlas`.
* **Maintain:** `brain health`, `brain inbox consolidate`, `brain manual freshness`, `brain sync status`, `brain backup`.
* **UI:** `brain ui` → open the printed URL.

Everything is ordinary files: open the vault in any editor. Edits made outside the app are picked up automatically.
