# Encryption

| Key | Where | Purpose |
|---|---|---|
| Device signing key (Ed25519) | `~/.brainos/secrets/device-keys.json` (0600) | signs relay requests and ops |
| Device exchange key (X25519) | same file | pairing key agreement |
| Vault key (256-bit) | `~/.brainos/secrets/vault-keys/<vault_id>.key` (0600) | root of all content keys |
| Content / op / blob-id subkeys | derived with HKDF-SHA256 from the vault key | AES-256-GCM, HMAC-SHA256 |
| Recovery KEK | derived from the recovery key with scrypt (N=2^15, r=8, p=1, salt bound to the vault id) | seals the vault key for recovery |
| Recovery authority (Ed25519) | derived deterministically from the recovery KEK, never stored | trust root: enrolls the first device, authorises recovery |

* AEAD: AES-256-GCM, random 96-bit nonce, `nonce | tag | ciphertext`, associated data binds the vault id and purpose.
* The relay stores: ciphertext blobs and ops, device public keys and names/types/OS (needed for the device list),
  the recovery-sealed vault key, op sizes and timestamps. It cannot read file names or contents.
* Metadata leaks: number of files changed, sizes (not padded), timing, number of devices.
* The recovery key (160 bits, `XXXX-XXXX-…`) is shown once and never stored by BrainOS. Lose it and every device,
  and the vault cannot be recovered from the relay.
* No custom cryptography: everything is Node's `crypto` (OpenSSL) primitives.
