# Recovery

* **One device lost**: pair a new one from any remaining device, then revoke the lost one.
* **All devices lost**: on a fresh install, `brain sync recover --relay URL --vault-id v_… --dir <empty-folder>` and
  enter the recovery key. BrainOS derives the KEK and the recovery authority, proves it to the relay, unseals the vault
  key, enrolls the new device and downloads the vault. The vault id is printed at setup and shown on the Sync screen; keep
  it with the recovery key.
* **Recovery key lost but a device remains**: the vault keeps working; there is no way to re-issue a recovery key yet
  (planned: rotation).
* **Relay lost**: any device still has the full vault. Set up a new relay with `brain sync setup <new-relay>` on a fresh
  vault copy, or point devices at a restored relay with `brain sync relay <url>`.
* Independently of sync, `brain backup` makes verified local archives.
