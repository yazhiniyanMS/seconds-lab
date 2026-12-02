import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { verifyB64, sha256hex } from './crypto.ts';
import { relayStats } from './relay-admin.ts';
import { enrollmentMessage } from './engine.ts';

/**
 * Minimal sync relay (docs/RELAY_DEPLOYMENT.md). Stores ciphertext ops and blobs, device public keys and pairing
 * handshakes. It never sees plaintext, file names or the vault key. Requests are signed by enrolled devices
 * (Ed25519 over method, path, timestamp, nonce, body hash); revoked devices are rejected.
 */
export interface RelayOptions { dataDir: string; port?: number; host?: string; quotaMB?: number; maxBlobMB?: number; /** When set, registering a new vault needs this token (x-relay-token header). */ registrationToken?: string }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, recovery_pub TEXT, recovery_box TEXT, created TEXT, bytes INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS devices (vault TEXT NOT NULL, id TEXT NOT NULL, sign_pub TEXT NOT NULL, kex_pub TEXT NOT NULL, enrolled_by TEXT, enrollment_sig TEXT, revoked INTEGER NOT NULL DEFAULT 0, last_seen TEXT, PRIMARY KEY (vault, id));
CREATE TABLE IF NOT EXISTS ops (rseq INTEGER PRIMARY KEY AUTOINCREMENT, vault TEXT NOT NULL, op_id TEXT NOT NULL, device TEXT NOT NULL, seq INTEGER NOT NULL, sealed TEXT NOT NULL, sig TEXT NOT NULL, at TEXT NOT NULL, UNIQUE (vault, op_id));
CREATE INDEX IF NOT EXISTS ops_vault ON ops(vault, rseq);
CREATE TABLE IF NOT EXISTS nonces (vault TEXT, device TEXT, nonce TEXT, ts INTEGER, PRIMARY KEY (vault, device, nonce));
CREATE TABLE IF NOT EXISTS pairings (id TEXT PRIMARY KEY, vault TEXT NOT NULL, code_hash TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL, eph_pub TEXT NOT NULL, expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, joiner TEXT, joiner_eph TEXT, sealed_key TEXT, status TEXT NOT NULL);
`;
const ID = /^[a-z0-9_-]{3,64}$/i, HEX = /^[0-9a-f]{16,128}$/;

const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export function createRelay(opts: RelayOptions) {
  mkdirSync(join(opts.dataDir, 'blobs'), { recursive: true });
  const db = new DatabaseSync(join(opts.dataDir, 'relay.db'));
  db.exec('PRAGMA journal_mode = WAL;' + SCHEMA);
  const quota = (opts.quotaMB ?? 2048) * 1048576, maxBlob = (opts.maxBlobMB ?? 64) * 1048576;
  const rate = new Map<string, { t: number; n: number }>();
  const json = (res: ServerResponse, code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const now = () => Date.now();

  async function body(req: IncomingMessage, max: number): Promise<Buffer> {
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c); }
    return Buffer.concat(chunks);
  }

  /** Verify a signed request from an enrolled, non-revoked device. Returns the device id. */
  function auth(req: IncomingMessage, path: string, buf: Buffer, vault: string, allowPubKey?: string): string {
    const h = req.headers.authorization ?? '';
    const m = /^BrainSig device=([\w-]+),ts=(\d+),nonce=([0-9a-f]{24}),sig=([A-Za-z0-9+/=]+)$/.exec(h);
    if (!m) throw Object.assign(new Error('signature required'), { status: 401 });
    const [, device, tsS, nonce, sig] = m; const ts = Number(tsS);
    if (Math.abs(now() - ts) > 5 * 60_000) throw Object.assign(new Error('stale request (clock skew > 5 min)'), { status: 401 });
    const d = db.prepare('SELECT sign_pub, revoked FROM devices WHERE vault = ? AND id = ?').get(vault, device) as any;
    const pub = d?.sign_pub ?? allowPubKey;
    if (!pub) throw Object.assign(new Error('unknown device'), { status: 403 });
    if (d?.revoked) throw Object.assign(new Error('device revoked'), { status: 403 });
    if (!verifyB64(pub, `${req.method}\n${path}\n${ts}\n${nonce}\n${sha256hex(buf)}`, sig)) throw Object.assign(new Error('bad signature'), { status: 401 });
    try { db.prepare('INSERT INTO nonces(vault, device, nonce, ts) VALUES (?,?,?,?)').run(vault, device, nonce, ts); }
    catch { throw Object.assign(new Error('replayed request'), { status: 401 }); }
    if (d) db.prepare('UPDATE devices SET last_seen = ? WHERE vault = ? AND id = ?').run(new Date().toISOString(), vault, device);
    return device;
  }
  const limited = (key: string, per10s: number) => { const t = now(); if (rate.size > 10_000) for (const [k, v] of rate) if (t - v.t > 10_000) rate.delete(k); const r = rate.get(key); if (!r || t - r.t > 10_000) { rate.set(key, { t, n: 1 }); return false; } return ++r.n > per10s; };
  const blobPath = (vault: string, id: string) => join(opts.dataDir, 'blobs', vault.replace(/[^\w-]/g, ''), id.slice(0, 2), id);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://relay');
    const path = url.pathname;
    const signed = url.pathname + url.search; // signature covers the query string too
    const ip = req.socket.remoteAddress ?? '?';
    if (limited(ip, 600)) return json(res, 429, { error: 'RATE_LIMITED' });
    // Operator endpoints need the registration/admin token (and are absent when none is configured).
    if ((path === '/v1/admin/stats' || path === '/metrics') && opts.registrationToken) {
      if (!safeEq(String(req.headers['x-relay-token'] ?? (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')), opts.registrationToken)) return json(res, 403, { error: 'FORBIDDEN' });
      const s = relayStats(opts.dataDir);
      if (path === '/v1/admin/stats') return json(res, 200, { ...s, uptime_s: Math.round(process.uptime()) });
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
      return void res.end(Object.entries({ vaults: s.vaults, devices: s.devices, revoked_devices: s.revoked_devices, ops: s.ops, blob_bytes: s.blob_bytes, db_bytes: s.db_bytes, uptime_seconds: Math.round(process.uptime()) }).map(([k, v]) => `# TYPE brainos_relay_${k} gauge\nbrainos_relay_${k} ${v}`).join('\n') + '\n');
    }
    if (path === '/health') return json(res, 200, { ok: true, version: 1, vaults: (db.prepare('SELECT COUNT(*) c FROM vaults').get() as any).c });
    db.prepare('DELETE FROM nonces WHERE ts < ?').run(now() - 10 * 60_000);
    db.prepare(`DELETE FROM pairings WHERE expires < ?`).run(now() - 60 * 60_000);

    // ---- Vault bootstrap: first device registers itself and the recovery authority public key.
    if (req.method === 'POST' && path === '/v1/vaults') {
      const buf = await body(req, 64 * 1024); const b = JSON.parse(buf.toString() || '{}');
      if (!ID.test(b.vault_id ?? '') || !ID.test(b.device?.id ?? '')) return json(res, 400, { error: 'VALIDATION' });
      if (opts.registrationToken && !safeEq(String(req.headers['x-relay-token'] ?? ''), opts.registrationToken)) return json(res, 403, { error: 'REGISTRATION_CLOSED', message: 'this relay needs a registration token to add a vault' });
      if (db.prepare('SELECT 1 FROM vaults WHERE id = ?').get(b.vault_id)) return json(res, 409, { error: 'EXISTS', message: 'vault already registered' });
      auth(req, signed, buf, b.vault_id, b.device.sign_pub);
      // Verify everything before writing anything, so a rejected request cannot claim the vault id.
      if (!b.recovery_pub || !verifyB64(b.recovery_pub, enrollmentMessage(b.vault_id, b.device), b.enrollment_sig ?? '')) return json(res, 400, { error: 'VALIDATION', message: 'first device must be enrolled by the recovery authority' });
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO vaults(id, recovery_pub, recovery_box, created) VALUES (?,?,?,?)').run(b.vault_id, b.recovery_pub, b.recovery_box ?? null, new Date().toISOString());
        db.prepare('INSERT INTO devices(vault, id, sign_pub, kex_pub, enrolled_by, enrollment_sig) VALUES (?,?,?,?,?,?)').run(b.vault_id, b.device.id, b.device.sign_pub, b.device.kex_pub, 'recovery', b.enrollment_sig);
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return json(res, 201, { ok: true });
    }
    // ---- Pairing (join/result are unauthenticated: the joining device is not enrolled yet; codes are single-use and expire).
    if (path === '/v1/pair/join' && req.method === 'POST') {
      if (limited(`join:${ip}`, 10)) return json(res, 429, { error: 'RATE_LIMITED' });
      const b = JSON.parse((await body(req, 16 * 1024)).toString() || '{}');
      const p = db.prepare(`SELECT * FROM pairings WHERE code_hash = ? AND status = 'open' AND expires > ?`).get(String(b.code_hash ?? ''), now()) as any;
      if (!p) return json(res, 404, { error: 'NOT_FOUND', message: 'unknown or expired pairing code' });
      if (p.attempts >= 5) return json(res, 429, { error: 'TOO_MANY_ATTEMPTS' });
      db.prepare('UPDATE pairings SET attempts = attempts + 1 WHERE id = ?').run(p.id);
      if (!ID.test(b.device?.id ?? '') || !b.device?.sign_pub || !b.device?.kex_pub || !b.eph_pub) return json(res, 400, { error: 'VALIDATION' });
      db.prepare(`UPDATE pairings SET joiner = ?, joiner_eph = ?, status = 'joined' WHERE id = ?`).run(JSON.stringify(b.device), b.eph_pub, p.id);
      return json(res, 200, { pairing_id: p.id, vault_id: p.vault, eph_pub: p.eph_pub });
    }
    let m = /^\/v1\/pair\/result\/([\w-]+)$/.exec(path);
    if (m && req.method === 'POST') {
      const buf = await body(req, 16 * 1024);
      const p = db.prepare(`SELECT * FROM pairings WHERE id = ?`).get(m[1]) as any;
      if (!p || !p.joiner) return json(res, 404, { error: 'NOT_FOUND' });
      const j = JSON.parse(p.joiner);
      auth(req, signed, buf, `pair:${p.id}`, j.sign_pub); // proves possession of the joining device key
      if (p.status === 'joined') return json(res, 202, { status: 'waiting_for_approval' });
      if (p.status === 'rejected') return json(res, 403, { error: 'REJECTED' });
      db.prepare(`UPDATE pairings SET status = 'done', sealed_key = NULL WHERE id = ?`).run(p.id); // deliver once
      return json(res, 200, { status: 'approved', sealed_key: p.sealed_key, vault_id: p.vault });
    }

    m = /^\/v1\/vaults\/([\w-]+)(\/.*)$/.exec(path);
    if (!m) return json(res, 404, { error: 'NOT_FOUND' });
    const [, vault, rest] = m;
    const v = db.prepare('SELECT * FROM vaults WHERE id = ?').get(vault) as any;
    if (!v) return json(res, 404, { error: 'NOT_FOUND', message: 'vault not registered on this relay' });

    // ---- Recovery: the recovery-wrapped vault key, released only to a request signed by the recovery authority.
    if (rest === '/recovery' && req.method === 'GET') {
      if (limited(`recovery:${ip}`, 5)) return json(res, 429, { error: 'RATE_LIMITED' });
      auth(req, signed, Buffer.alloc(0), vault, v.recovery_pub);
      return json(res, 200, { recovery_box: v.recovery_box });
    }

    // ---- Device enrollment (by an active device during pairing, or by the recovery authority).
    if (rest === '/devices' && req.method === 'POST') {
      const buf = await body(req, 64 * 1024); const b = JSON.parse(buf.toString() || '{}');
      const d = b.device ?? {};
      if (!ID.test(d.id ?? '') || !d.sign_pub || !d.kex_pub) return json(res, 400, { error: 'VALIDATION' });
      auth(req, signed, buf, vault, d.sign_pub);
      const author = b.enrolled_by === 'recovery' ? v.recovery_pub : (db.prepare('SELECT sign_pub FROM devices WHERE vault = ? AND id = ? AND revoked = 0').get(vault, b.enrolled_by ?? '') as any)?.sign_pub;
      if (!author || !verifyB64(author, enrollmentMessage(vault, d), b.enrollment_sig ?? '')) return json(res, 403, { error: 'FORBIDDEN', message: 'enrollment must be signed by an active device or the recovery key' });
      const existing = db.prepare('SELECT revoked FROM devices WHERE vault = ? AND id = ?').get(vault, d.id) as any;
      if (existing?.revoked) return json(res, 403, { error: 'FORBIDDEN', message: 'device was revoked' });
      db.prepare('INSERT OR REPLACE INTO devices(vault, id, sign_pub, kex_pub, enrolled_by, enrollment_sig, revoked) VALUES (?,?,?,?,?,?,0)').run(vault, d.id, d.sign_pub, d.kex_pub, b.enrolled_by, b.enrollment_sig);
      return json(res, 201, { ok: true });
    }

    const buf = req.method === 'PUT' || req.method === 'POST' ? await body(req, maxBlob + 1024) : Buffer.alloc(0);
    const device = auth(req, signed, buf, vault);
    if (rest === '/devices' && req.method === 'GET') return json(res, 200, { devices: db.prepare('SELECT id, sign_pub, kex_pub, enrolled_by, enrollment_sig, revoked, last_seen FROM devices WHERE vault = ?').all(vault) });
    if ((m = /^\/devices\/([\w-]+)\/revoke$/.exec(rest)) && req.method === 'POST') {
      if (m[1] === device) return json(res, 400, { error: 'VALIDATION', message: 'cannot revoke yourself' });
      db.prepare('UPDATE devices SET revoked = 1 WHERE vault = ? AND id = ?').run(vault, m[1]);
      return json(res, 200, { revoked: m[1] });
    }
    if (rest === '/ops' && req.method === 'POST') {
      const b = JSON.parse(buf.toString() || '{}');
      if (!Array.isArray(b.ops) || b.ops.length > 500) return json(res, 400, { error: 'VALIDATION' });
      const ins = db.prepare('INSERT OR IGNORE INTO ops(vault, op_id, device, seq, sealed, sig, at) VALUES (?,?,?,?,?,?,?)');
      let added = 0;
      for (const o of b.ops) {
        if (o.device !== device || !/^[\w-]+:\d+$/.test(o.op_id ?? '') || typeof o.sealed !== 'string' || o.sealed.length > 200_000) return json(res, 400, { error: 'VALIDATION', message: 'ops must be from the signing device' });
        added += Number(ins.run(vault, o.op_id, device, o.seq, o.sealed, o.sig, new Date().toISOString()).changes);
      }
      return json(res, 200, { accepted: b.ops.length, added });
    }
    if (rest === '/ops' && req.method === 'GET') {
      const after = Number(url.searchParams.get('after') ?? 0), limit = Math.min(Number(url.searchParams.get('limit') ?? 200), 1000);
      return json(res, 200, { ops: db.prepare('SELECT rseq, op_id, device, seq, sealed, sig FROM ops WHERE vault = ? AND rseq > ? ORDER BY rseq LIMIT ?').all(vault, after, limit) });
    }
    if ((m = /^\/blobs\/([0-9a-f]{64})$/.exec(rest))) {
      const p = blobPath(vault, m[1]);
      if (req.method === 'HEAD') { res.writeHead(existsSync(p) ? 200 : 404).end(); return; }
      if (req.method === 'GET') { if (!existsSync(p)) return json(res, 404, { error: 'NOT_FOUND' }); res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(readFileSync(p)); return; }
      if (req.method === 'PUT') {
        if (buf.length > maxBlob) return json(res, 413, { error: 'BLOB_TOO_LARGE' });
        if (v.bytes + buf.length > quota) return json(res, 507, { error: 'QUOTA_EXCEEDED' });
        if (!existsSync(p)) { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, buf); db.prepare('UPDATE vaults SET bytes = bytes + ? WHERE id = ?').run(buf.length, vault); }
        return json(res, 201, { ok: true });
      }
    }
    if (rest === '/pair' && req.method === 'POST') {
      const b = JSON.parse(buf.toString() || '{}');
      if (!HEX.test(b.code_hash ?? '') || !b.eph_pub) return json(res, 400, { error: 'VALIDATION' });
      const id = sha256hex(`${vault}:${b.code_hash}:${now()}`).slice(0, 24);
      db.prepare(`INSERT INTO pairings(id, vault, code_hash, created_by, eph_pub, expires, status) VALUES (?,?,?,?,?,?,'open')`).run(id, vault, b.code_hash, device, b.eph_pub, now() + 10 * 60_000);
      return json(res, 201, { pairing_id: id, expires_in: 600 });
    }
    if ((m = /^\/pair\/([\w-]+)$/.exec(rest)) && req.method === 'GET') {
      const p = db.prepare('SELECT * FROM pairings WHERE id = ? AND vault = ?').get(m[1], vault) as any;
      if (!p) return json(res, 404, { error: 'NOT_FOUND' });
      return json(res, 200, { status: p.status, expires: p.expires, joiner: p.joiner ? JSON.parse(p.joiner) : null, joiner_eph: p.joiner_eph });
    }
    if ((m = /^\/pair\/([\w-]+)\/(approve|reject)$/.exec(rest)) && req.method === 'POST') {
      const p = db.prepare(`SELECT * FROM pairings WHERE id = ? AND vault = ? AND status = 'joined' AND created_by = ?`).get(m[1], vault, device) as any;
      if (!p) return json(res, 404, { error: 'NOT_FOUND' });
      if (m[2] === 'reject') { db.prepare(`UPDATE pairings SET status = 'rejected' WHERE id = ?`).run(p.id); return json(res, 200, { ok: true }); }
      const b = JSON.parse(buf.toString() || '{}');
      const j = JSON.parse(p.joiner);
      if (!verifyB64((db.prepare('SELECT sign_pub FROM devices WHERE vault = ? AND id = ?').get(vault, device) as any).sign_pub, enrollmentMessage(vault, j), b.enrollment_sig ?? ''))
        return json(res, 400, { error: 'VALIDATION', message: 'bad enrollment signature' });
      db.prepare('INSERT OR REPLACE INTO devices(vault, id, sign_pub, kex_pub, enrolled_by, enrollment_sig, revoked) VALUES (?,?,?,?,?,?,0)').run(vault, j.id, j.sign_pub, j.kex_pub, device, b.enrollment_sig);
      db.prepare(`UPDATE pairings SET status = 'approved', sealed_key = ? WHERE id = ?`).run(String(b.sealed_key ?? ''), p.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'NOT_FOUND' });
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e) => { if (!res.headersSent) json(res, (e as any).status ?? 500, { error: (e as any).status ? 'REJECTED' : 'INTERNAL', message: (e as Error).message }); });
  });
  return {
    server, db,
    async listen() { await new Promise<void>((r, j) => { server.once('error', j); server.listen(opts.port ?? 7900, opts.host ?? '127.0.0.1', () => r()); }); return `http://${opts.host === '0.0.0.0' ? '127.0.0.1' : (opts.host ?? '127.0.0.1')}:${(server.address() as any).port}`; },
    close: () => new Promise<void>((r) => server.close(() => { db.close(); r(); })),
    stats: () => ({ vaults: db.prepare('SELECT id, bytes FROM vaults').all(), ops: (db.prepare('SELECT COUNT(*) c FROM ops').get() as any).c, disk: existsSync(join(opts.dataDir, 'relay.db')) ? statSync(join(opts.dataDir, 'relay.db')).size : 0 }),
  };
}
