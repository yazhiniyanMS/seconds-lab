import { readdirSync, readFileSync, statSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { join, dirname, extname, basename } from 'node:path';
import { err } from '../core/errors.ts';
import { nowIso } from '../core/ids.ts';
import { atomicWrite, isTempFile } from '../core/atomic.ts';
import { tx } from '../index/db.ts';
import { seal, open, subkey, blobId, signB64, verifyB64, sha256hex } from './crypto.ts';
import { deviceKeys, vaultKey, DeviceRegistry } from './devices.ts';
import { RelayClient } from './client.ts';
import type { Brain } from '../brain.ts';

/**
 * File-level replication with version vectors (docs/SYNC_ARCHITECTURE.md).
 * Only vault source files are synced — never the SQLite index, embeddings or caches (each device rebuilds them).
 */
export type VV = Record<string, number>;
const SKIP = new Set(['.git', 'node_modules', '.DS_Store', '.stfolder', '.stversions', '.obsidian']);
const MAX_FILE = 50 * 1024 * 1024;

export function compareVV(a: VV, b: VV): 'equal' | 'ahead' | 'behind' | 'concurrent' {
  let ahead = false, behind = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = a[k] ?? 0, y = b[k] ?? 0; if (x > y) ahead = true; if (x < y) behind = true; }
  return ahead && behind ? 'concurrent' : ahead ? 'ahead' : behind ? 'behind' : 'equal';
}
export const mergeVV = (a: VV, b: VV): VV => { const o: VV = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = Math.max(o[k] ?? 0, v); return o; };

interface OpMeta { path: string; hash: string | null; size: number; vv: VV; deleted: boolean; at: string; device: string; seq: number }
export interface SyncReport { scanned: number; local_changes: number; pushed: number; pulled: number; applied: number; conflicts: string[]; skipped: number; errors: string[]; ms: number }

export class SyncEngine {
  brain: Brain;
  registry: DeviceRegistry;
  constructor(brain: Brain) { this.brain = brain; this.registry = new DeviceRegistry(brain); }
  get db() { return this.brain.syncDb; }
  get vid() { return this.brain.vault.meta.vault_id; }
  get self() { return deviceKeys(); }
  meta(k: string): string | undefined { return (this.db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(k) as any)?.value; }
  setMeta(k: string, v: string) { this.db.prepare('INSERT OR REPLACE INTO sync_meta(key, value) VALUES (?, ?)').run(k, v); }
  key(): Buffer { const k = vaultKey(this.vid); if (!k) throw err('SYNC_NOT_SETUP', 'Sync is not set up on this device (brain sync init, or pair with another device)'); return k; }

  /** Detect local changes and append them to the durable outbox. Safe to call any time. */
  scanLocal(): { scanned: number; changes: number } {
    const root = this.brain.vault.root, me = this.self.device_id;
    const state = new Map<string, any>((this.db.prepare('SELECT * FROM sync_state').all() as any[]).map((r) => [r.path, r]));
    const seen = new Set<string>();
    let changes = 0, scanned = 0;
    const record = (path: string, hash: string | null, size: number, mtime: number, deleted: boolean) => {
      const cur = state.get(path);
      const vv: VV = cur ? JSON.parse(cur.vv) : {};
      vv[me] = (vv[me] ?? 0) + 1;
      const seq = Number(this.meta('seq') ?? 0) + 1, at = nowIso();
      this.setMeta('seq', String(seq));
      this.db.prepare('INSERT OR REPLACE INTO sync_state(path, hash, size, mtime, vv, deleted, updated) VALUES (?,?,?,?,?,?,?)').run(path, hash, size, mtime, JSON.stringify(vv), deleted ? 1 : 0, at);
      this.db.prepare(`INSERT INTO sync_ops(op_id, device, seq, path, hash, size, vv, deleted, at, direction, status) VALUES (?,?,?,?,?,?,?,?,?,'out','pending')`)
        .run(`${me}:${seq}`, me, seq, path, hash, size, JSON.stringify(vv), deleted ? 1 : 0, at);
      changes++;
    };
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(e.name) || isTempFile(e.name)) continue;
        const abs = join(dir, e.name);
        if (e.isDirectory()) { walk(abs); continue; }
        if (!e.isFile()) continue;
        const rel = this.brain.vault.rel(abs);
        seen.add(rel); scanned++;
        const st = statSync(abs);
        if (st.size > MAX_FILE) continue;
        const cur = state.get(rel);
        if (cur && !cur.deleted && cur.size === st.size && cur.mtime === st.mtimeMs) continue;
        const hash = sha256hex(readFileSync(abs));
        if (cur && !cur.deleted && cur.hash === hash) { this.db.prepare('UPDATE sync_state SET mtime = ?, size = ? WHERE path = ?').run(st.mtimeMs, st.size, rel); continue; }
        record(rel, hash, st.size, st.mtimeMs, false);
      }
    };
    tx(this.db, () => {
      walk(root);
      for (const [path, cur] of state) if (!seen.has(path) && !cur.deleted) record(path, null, 0, 0, true);
    });
    return { scanned, changes };
  }

  private client(url?: string): RelayClient {
    const relay = url ?? this.meta('relay');
    if (!relay) throw err('NO_RELAY', 'No relay configured (brain sync relay <url>)');
    return new RelayClient(relay, this.vid, this.self.device_id, this.self.signPriv);
  }

  /** Upload pending local changes (encrypted). Ops whose file changed again since are superseded by the newer op. */
  async push(c = this.client()): Promise<{ pushed: number; skipped: number }> {
    const key = this.key();
    const opsKey = subkey(key, 'ops'), blobKey = subkey(key, 'blobs');
    const pending = this.db.prepare(`SELECT * FROM sync_ops WHERE direction = 'out' AND status = 'pending' ORDER BY seq`).all() as any[];
    let pushed = 0, skipped = 0;
    const batch: any[] = [];
    for (const op of pending) {
      if (!op.deleted) {
        let buf: Buffer;
        try { buf = readFileSync(this.brain.vault.path(op.path)); } catch { buf = Buffer.alloc(0); }
        if (sha256hex(buf) !== op.hash) { this.db.prepare(`UPDATE sync_ops SET status = 'superseded' WHERE op_id = ?`).run(op.op_id); skipped++; continue; }
        const id = blobId(key, op.hash);
        if (!(await c.req('HEAD', c.v(`/blobs/${id}`)))) await c.req('PUT', c.v(`/blobs/${id}`), undefined, { raw: seal(blobKey, buf, `${this.vid}:blob:${op.hash}`) });
      }
      const meta: OpMeta = { path: op.path, hash: op.hash, size: op.size, vv: JSON.parse(op.vv), deleted: !!op.deleted, at: op.at, device: op.device, seq: op.seq };
      const sealed = seal(opsKey, Buffer.from(JSON.stringify(meta)), `${this.vid}:op:${op.op_id}`).toString('base64');
      batch.push({ op_id: op.op_id, device: op.device, seq: op.seq, sealed, sig: signB64(this.self.signPriv, `${op.op_id}\n${sealed}`) });
      if (batch.length >= 100) { await c.req('POST', c.v('/ops'), { ops: batch.splice(0) }); }
    }
    if (batch.length) await c.req('POST', c.v('/ops'), { ops: batch });
    for (const op of pending) this.db.prepare(`UPDATE sync_ops SET status = 'pushed' WHERE op_id = ? AND status = 'pending'`).run(op.op_id);
    pushed = pending.length - skipped;
    return { pushed, skipped };
  }

  /** Public key for an op's device: vault registry first, else a relay enrollment signed by a known device or recovery. */
  private async signerKey(c: RelayClient, deviceId: string, cache: Map<string, string | null>): Promise<string | null> {
    if (cache.has(deviceId)) return cache.get(deviceId)!;
    const reg = this.registry.get(deviceId);
    if (reg) { const k = reg.revoked ? null : reg.sign_pub; cache.set(deviceId, k); return k; }
    const list = (await c.req('GET', c.v('/devices'))).devices as any[];
    const d = list.find((x) => x.id === deviceId);
    let ok = false;
    if (d && !d.revoked) {
      const recoveryPub = this.meta('recovery_pub') ?? (this.brain.vault.exists('system/sync/recovery.json') ? JSON.parse(this.brain.vault.read('system/sync/recovery.json')).recovery_authority_pub : undefined);
      const author = d.enrolled_by === 'recovery' ? recoveryPub
        : this.registry.get(d.enrolled_by)?.sign_pub ?? (list.find((x) => x.id === d.enrolled_by && !x.revoked && x.enrolled_by === 'recovery' && recoveryPub && verifyB64(recoveryPub, enrollmentMessage(this.vid, x), x.enrollment_sig))?.sign_pub);
      ok = !!author && verifyB64(author, enrollmentMessage(this.vid, d), d.enrollment_sig);
    }
    cache.set(deviceId, ok ? d.sign_pub : null);
    return ok ? d.sign_pub : null;
  }

  /** Download, verify, decrypt and apply remote changes since the last checkpoint. */
  async pull(c = this.client()): Promise<{ pulled: number; applied: number; conflicts: string[]; errors: string[] }> {
    const key = this.key();
    const opsKey = subkey(key, 'ops'), blobKey = subkey(key, 'blobs');
    const me = this.self.device_id;
    const keys = new Map<string, string | null>();
    let after = Number(this.meta('cursor') ?? 0), pulled = 0, applied = 0;
    const conflicts: string[] = [], errors: string[] = [];
    for (;;) {
      const r = await c.req('GET', c.v(`/ops?after=${after}&limit=200`));
      if (!r.ops.length) break;
      for (const o of r.ops) {
        pulled++;
        if (o.device !== me && !this.db.prepare('SELECT 1 FROM sync_ops WHERE op_id = ?').get(o.op_id)) {
          const pub = await this.signerKey(c, o.device, keys);
          if (!pub || !verifyB64(pub, `${o.op_id}\n${o.sealed}`, o.sig)) { errors.push(`rejected ${o.op_id}: unknown, revoked or invalid signature`); }
          else {
            let meta: OpMeta;
            try { meta = JSON.parse(open(opsKey, Buffer.from(o.sealed, 'base64'), `${this.vid}:op:${o.op_id}`).toString('utf8')); }
            catch (e) { errors.push(`rejected ${o.op_id}: ${(e as Error).message}`); after = o.rseq; this.setMeta('cursor', String(after)); continue; }
            if (meta.device !== o.device || `${meta.device}:${meta.seq}` !== o.op_id) { errors.push(`rejected ${o.op_id}: device mismatch`); }
            else {
              let content: Buffer | null = null;
              if (!meta.deleted) {
                const box = await c.req('GET', c.v(`/blobs/${blobId(key, meta.hash!)}`), undefined, { json: false });
                content = open(blobKey, box, `${this.vid}:blob:${meta.hash}`);
                if (sha256hex(content) !== meta.hash) throw err('INTEGRITY', `content hash mismatch for ${o.op_id}`);
              }
              const res = this.apply(meta, content);
              if (res === 'conflict') conflicts.push(meta.path);
              if (res !== 'ignored') applied++;
              this.db.prepare(`INSERT OR IGNORE INTO sync_ops(op_id, device, seq, path, hash, size, vv, deleted, at, direction, status) VALUES (?,?,?,?,?,?,?,?,?,'in',?)`)
                .run(o.op_id, meta.device, meta.seq, meta.path, meta.hash, meta.size, JSON.stringify(meta.vv), meta.deleted ? 1 : 0, meta.at, res);
            }
          }
        }
        after = o.rseq;
        this.setMeta('cursor', String(after)); // checkpoint after every op: an interrupted pull resumes here
      }
      if (r.ops.length < 200) break;
    }
    if (applied) this.brain.indexer.scan();
    return { pulled, applied, conflicts, errors };
  }

  /** Apply one remote version. Returns what happened. Never loses data: concurrent edits produce a conflict copy. */
  apply(m: OpMeta, content: Buffer | null): 'applied' | 'ignored' | 'merged' | 'conflict' {
    if (m.path.split('/').some((p) => p === '..' || p === '') || m.path.startsWith('/')) throw err('PATH_TRAVERSAL', `unsafe path in remote op: ${m.path}`);
    const abs = this.brain.vault.path(m.path);
    const me = this.self.device_id;
    const cur = this.db.prepare('SELECT * FROM sync_state WHERE path = ?').get(m.path) as any;
    const local: VV = cur ? JSON.parse(cur.vv) : {};
    const rel = compareVV(m.vv, local);
    const write = () => {
      if (m.deleted) { if (existsSync(abs)) unlinkSync(abs); }
      else { mkdirSync(dirname(abs), { recursive: true }); atomicWrite(abs, content!); }
      const st = m.deleted ? null : statSync(abs);
      this.db.prepare('INSERT OR REPLACE INTO sync_state(path, hash, size, mtime, vv, deleted, updated) VALUES (?,?,?,?,?,?,?)')
        .run(m.path, m.hash, m.size, st?.mtimeMs ?? 0, JSON.stringify(m.vv), m.deleted ? 1 : 0, nowIso());
    };
    if (rel === 'equal' || rel === 'behind') return 'ignored';
    if (rel === 'ahead') { write(); return 'applied'; }
    // Concurrent.
    if ((cur?.deleted ? null : cur?.hash) === (m.deleted ? null : m.hash)) {
      this.db.prepare('UPDATE sync_state SET vv = ? WHERE path = ?').run(JSON.stringify(mergeVV(local, m.vv)), m.path);
      return 'merged';
    }
    if (m.deleted) {
      // Remote deleted, local edited: keep the edit and re-publish it as the newer version.
      this.bumpLocal(m.path, mergeVV(local, m.vv));
      return 'conflict';
    }
    if (cur?.deleted || !existsSync(abs)) { write(); return 'applied'; } // local deleted, remote edited: keep the edit
    // Both edited. Every device picks the same winner (higher content hash) and stores the losing version as a conflict
    // copy whose name derives from the losing version itself, so all devices converge on identical files.
    const remoteWins = m.hash! > cur.hash;
    const lw = this.db.prepare(`SELECT device, at FROM sync_ops WHERE path = ? AND hash = ? ORDER BY rowid DESC LIMIT 1`).get(m.path, cur.hash) as any;
    const loser = remoteWins ? { content: readFileSync(abs), at: lw?.at ?? cur.updated, device: lw?.device ?? me } : { content: content!, at: m.at, device: m.device };
    const copy = conflictName(m.path, loser.at, loser.device);
    if (!existsSync(this.brain.vault.path(copy))) atomicWrite(this.brain.vault.path(copy), loser.content);
    const merged = mergeVV(local, m.vv);
    if (remoteWins) write();
    else this.publish(m.path, merged); // local content now carries the merged history so the other side adopts it
    if (remoteWins) this.db.prepare('UPDATE sync_state SET vv = ? WHERE path = ?').run(JSON.stringify(merged), m.path);
    return 'conflict';
  }

  /** Enqueue the current local content of `path` with a given version vector (no counter bump). */
  private publish(path: string, vv: VV) {
    const me = this.self.device_id, at = nowIso();
    const abs = this.brain.vault.path(path);
    const st = statSync(abs);
    const hash = sha256hex(readFileSync(abs));
    const seq = Number(this.meta('seq') ?? 0) + 1; this.setMeta('seq', String(seq));
    this.db.prepare('INSERT OR REPLACE INTO sync_state(path, hash, size, mtime, vv, deleted, updated) VALUES (?,?,?,?,?,0,?)').run(path, hash, st.size, st.mtimeMs, JSON.stringify(vv), at);
    this.db.prepare(`INSERT INTO sync_ops(op_id, device, seq, path, hash, size, vv, deleted, at, direction, status) VALUES (?,?,?,?,?,?,?,0,?,'out','pending')`)
      .run(`${me}:${seq}`, me, seq, path, hash, st.size, JSON.stringify(vv), at);
  }

  private bumpLocal(path: string, vv: VV) {
    const me = this.self.device_id;
    vv[me] = (vv[me] ?? 0) + 1;
    const abs = this.brain.vault.path(path);
    const st = existsSync(abs) ? statSync(abs) : null;
    const hash = st ? sha256hex(readFileSync(abs)) : null;
    const seq = Number(this.meta('seq') ?? 0) + 1; this.setMeta('seq', String(seq));
    this.db.prepare('INSERT OR REPLACE INTO sync_state(path, hash, size, mtime, vv, deleted, updated) VALUES (?,?,?,?,?,?,?)').run(path, hash, st?.size ?? 0, st?.mtimeMs ?? 0, JSON.stringify(vv), st ? 0 : 1, nowIso());
    this.db.prepare(`INSERT INTO sync_ops(op_id, device, seq, path, hash, size, vv, deleted, at, direction, status) VALUES (?,?,?,?,?,?,?,?,?,'out','pending')`)
      .run(`${me}:${seq}`, me, seq, path, hash, st?.size ?? 0, JSON.stringify(vv), st ? 0 : 1, nowIso());
  }

  /** One full round: scan → push → pull → push (conflict resolutions/new copies). */
  async syncNow(url?: string): Promise<SyncReport> {
    const t0 = performance.now();
    const c = this.client(url);
    const s = this.scanLocal();
    const p1 = await this.push(c);
    const pl = await this.pull(c);
    const s2 = this.scanLocal(); // conflict copies written by pull become local changes
    const p2 = await this.push(c);
    const rep: SyncReport = { scanned: s.scanned, local_changes: s.changes + s2.changes, pushed: p1.pushed + p2.pushed, pulled: pl.pulled, applied: pl.applied, conflicts: pl.conflicts,
      skipped: p1.skipped + p2.skipped, errors: pl.errors, ms: Math.round(performance.now() - t0) };
    this.setMeta('last_sync', nowIso());
    this.setMeta('last_report', JSON.stringify(rep));
    // Not written to the vault audit log: that file is itself synced, so logging every round would create a change each round.
    return rep;
  }

  status() {
    const q = (sql: string) => (this.db.prepare(sql).get() as any).c as number;
    return { configured: !!vaultKey(this.vid), vault_id: this.vid, relay: this.meta('relay') ?? null, device: this.self.device_id, last_sync: this.meta('last_sync') ?? null,
      last_report: this.meta('last_report') ? JSON.parse(this.meta('last_report')!) : null, last_error: this.meta('last_error') ?? null,
      pending: q(`SELECT COUNT(*) c FROM sync_ops WHERE direction = 'out' AND status = 'pending'`), tracked_files: q('SELECT COUNT(*) c FROM sync_state WHERE deleted = 0'),
      devices: this.registry.list().map((d) => ({ ...d, sign_pub: undefined, kex_pub: undefined, self: d.device_id === this.self.device_id })) };
  }
}

/** Canonical bytes an enrolling device's record is signed over. */
/** Deterministic conflict-copy name from the losing version's own timestamp and device (identical on every device). */
export function conflictName(path: string, at: string, device: string): string {
  const ext = extname(path), stamp = at.replace(/[-:T]/g, '').slice(0, 14).replace(/(\d{8})(\d{6})/, '$1-$2');
  return join(dirname(path), `${basename(path, ext)}.sync-conflict-${stamp}-${device.slice(-7).toUpperCase()}${ext}`).split('\\').join('/');
}

export const enrollmentMessage = (vaultId: string, d: { id: string; sign_pub: string; kex_pub: string }) => `brainos-enroll\n${vaultId}\n${d.id}\n${d.sign_pub}\n${d.kex_pub}`;
