# Running a relay

```bash
brain relay --port 7900 --data ~/.brainos/relay            # local / LAN testing (127.0.0.1 by default)
brain relay --host 0.0.0.0 --port 7900 --quota-mb 4096       # all interfaces; put HTTPS in front
docker build -f Dockerfile.relay -t brainos-relay .
docker run -d -p 7900:7900 -v brainos-relay:/data brainos-relay
```

* Clients refuse plain `http://` relays except on localhost / private addresses. Use HTTPS (Caddy, nginx, Cloudflare
  Tunnel, Tailscale) for anything reachable from the internet.
* Limits: per-vault quota (default 2 GB), max blob 64 MB. Oversize → `413`.
* Back up the data directory (`relay.db` + `blobs/`); it is ciphertext, but losing it means devices re-upload.
* The relay is a single process with SQLite; it is meant for one person's devices, not multi-tenant hosting.
