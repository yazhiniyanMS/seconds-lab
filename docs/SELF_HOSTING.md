# Self-hosting the sync relay (Milestone 16)

You never *need* to self-host: BrainOS works on one device, and folder sync (Syncthing, iCloud, …) works without a
server. A relay is for end-to-end encrypted sync between your own devices over the internet. It stores ciphertext,
device public keys and sizes/timing only (docs/ENCRYPTION.md). **Losing a relay loses nothing**: every device holds the
full vault.

## Pick a host
| Where | How |
|---|---|
| Any Linux VPS, home server, mini PC | Docker (below) or systemd (`deploy/brainos-relay.service`) |
| NAS (Synology Container Manager, QNAP, TrueNAS apps, Unraid) | Run the image built from `Dockerfile.relay` with a volume on `/data` and `BRAINOS_RELAY_TOKEN` set; put the NAS reverse proxy (or Tailscale) in front for HTTPS |
| Raspberry Pi (arm64) | Same image or systemd unit; Node ≥ 24 is the only requirement |
| Behind a home router | Use Tailscale/WireGuard (relay on the tailnet; devices reach it by its tailnet name) — no port forwarding |

## Docker with automatic HTTPS
```bash
cd deploy && cp relay.env.example .env && $EDITOR .env Caddyfile
```
```bash
docker compose up -d
```
Then on each device: `brain sync setup https://relay.example.com --relay-token <token>` (first device), pair the others
with QR as usual. Plain `http://` is accepted only for localhost and private-network addresses.

## Security checklist
* `BRAINOS_RELAY_TOKEN` is required for any non-loopback listener (the CLI refuses otherwise): it gates *new vaults*
  and the operator endpoints. Existing devices do not need it.
* Keep the relay behind HTTPS (Caddy/nginx/Cloudflare Tunnel/Tailscale). The signed-request scheme prevents tampering and
  replay but HTTPS hides metadata from the network.
* Limits: per-vault quota (`--quota-mb`, default 2048), max blob 64 MB, per-IP rate limits, 5-minute clock skew.
* Not multi-tenant hosting: one operator, one SQLite file.

## Monitoring
* `GET /health` (no auth): `{ ok, vaults }` — for Docker/uptime checks.
* `GET /v1/admin/stats` and `GET /metrics` (Prometheus text) with `Authorization: Bearer <token>`: vaults, devices,
  revoked devices, ops, blob and database bytes, uptime. Absent when no token is configured.
* `brain relay stats --data DIR` reads the same numbers offline.

## Backups
```bash
brain relay backup --data /var/lib/brainos/relay --out /backups/relay-$(date +%F).tar.gz
```
Safe while the relay runs (SQLite `VACUUM INTO` snapshot + immutable blob files). Restore into an empty folder:
```bash
brain relay restore relay-2026-12-02.tar.gz --data /var/lib/brainos/relay-new
```
The restore runs an integrity check and prints the vault/op counts.

## Migration to another host
1. `brain relay backup` on the old host, copy the archive, `brain relay restore` on the new host, start it.
2. On every device: `brain sync relay https://new-relay.example.com` (or Sync & Devices). Devices keep their keys
   and cursors; nothing is re-uploaded unless the backup was older than the devices' last sync (then they simply push
   the difference).
3. No backup? Start an empty relay and run `brain sync relay <url>` on a device with the full vault, then
   `brain sync setup` is not needed again only if the vault is registered; otherwise run it on one device and re-pair.

## Upgrades
Install the new release (`npm install -g <tarball>` or rebuild the image) and restart. The relay's SQLite schema is
created on startup; take a backup first.

## Recovery
Lost relay + lost devices: the recovery key and vault id restore the vault from any relay that still has the data
(docs/RECOVERY.md). Lost recovery key but devices remain: the vault keeps working.

## Verified
Tested: relay in Docker build context, backup/restore round trip with a live second relay, stats/metrics auth, token
gating (test/relay-admin.test.ts). **Not tested here**: `docker compose` on a real host (no Docker on this Mac),
systemd unit on Linux, NAS apps, Tailscale.
