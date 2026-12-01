# Conflicts in encrypted sync

Every file carries a version vector `{device: counter}`.

* Remote vector dominates → apply. Local dominates → ignore. Equal → nothing to do.
* **Concurrent** (each has edits the other has not seen): both devices pick the same winner — the version with the
  higher content hash — and merge the vectors. The loser is written next to the file as
  `name.sync-conflict-YYYYMMDD-HHMMSS-DEVICE.md`, named from the loser's own timestamp and device so every device
  creates the identical copy (no ping-pong, no duplicated copies).
* Delete vs edit: the edit wins and is re-published as the newer version.
* Conflict copies show up in Sync & Devices → Conflicts and `brain sync conflicts`; resolve with keep original / keep
  conflict / keep both. Losing versions go to `archive/conflicts/`, never deleted.
* No automatic three-way merge of text yet.
