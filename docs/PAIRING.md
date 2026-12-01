# Pairing a device

1. Existing device: Sync & Devices → **Add a device** (or `brain sync pair`). Shows a QR code and a payload
   `brainos-pair:v1:<relay>:<vault_id>:<name>:<CODE>`, valid 10 minutes, single use.
2. New device: `brain sync join "<payload>" <empty-folder>` (a phone app would scan the QR).
3. Both devices create ephemeral X25519 keys; the relay only relays public keys (it sees a hash of the code, not the code).
4. Both show a **6-digit confirmation code** derived from the shared secret. Compare them. A relay or network attacker
   who swaps keys produces different codes.
5. On "codes match", the existing device enrolls the new device (signs its public keys) and sends the vault key and the
   trust root sealed under the pairing shared key. Mismatch → pairing rejected, nothing is sent.
6. The new device downloads and decrypts the vault, then syncs normally.

Revoking: Sync & Devices → **Revoke** (or `brain sync revoke <device>`). The relay refuses that device's requests and
other devices ignore ops it signs afterwards. **Revocation cannot erase data already on that device**, and the vault key
is not rotated yet (planned): a revoked device that kept a copy of the key and ciphertext could still decrypt old data.
