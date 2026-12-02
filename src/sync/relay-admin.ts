import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { err } from '../core/errors.ts';

/**
 * Relay operations (docs/SELF_HOSTING.md): consistent backup/restore of the relay's data directory and read-only stats.
 * The relay stores only ciphertext, device public keys and metadata, so its backups need no extra secrecy beyond
 * what you would give any private server backup — but a lost relay never loses data: every device holds the vault.
 */
const dirSize = (d: string): number => !existsSync(d) ? 0 : readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? dirSize(join(d, e.name)) : statSync(join(d, e.name)).size), 0);

export function relayStats(dataDir: string) {
  const db = new DatabaseSync(join(dataDir, 'relay.db'), { readOnly: true });
  try {
    const one = (sql: string) => (db.prepare(sql).get() as any).c as number;
    return { vaults: one('SELECT COUNT(*) c FROM vaults'), devices: one('SELECT COUNT(*) c FROM devices WHERE revoked = 0'), revoked_devices: one('SELECT COUNT(*) c FROM devices WHERE revoked = 1'),
      ops: one('SELECT COUNT(*) c FROM ops'), blob_bytes: dirSize(join(dataDir, 'blobs')), db_bytes: statSync(join(dataDir, 'relay.db')).size };
  } finally { db.close(); }
}

/** Consistent snapshot while the relay may be running: `VACUUM INTO` for the database + the immutable blob files. */
export function backupRelay(dataDir: string, outFile: string): { file: string; bytes: number } {
  const src = resolve(dataDir), out = resolve(outFile);
  if (!existsSync(join(src, 'relay.db'))) throw err('NOT_FOUND', `No relay data in ${src}`);
  const stage = join(dirname(out), `.relay-backup-${process.pid}`);
  rmSync(stage, { recursive: true, force: true }); mkdirSync(stage, { recursive: true });
  try {
    const db = new DatabaseSync(join(src, 'relay.db'), { readOnly: true });
    try { db.exec(`VACUUM INTO '${join(stage, 'relay.db').replace(/'/g, "''")}'`); } finally { db.close(); }
    const t = spawnSync('tar', ['-czf', out, '-C', stage, 'relay.db', ...(existsSync(join(src, 'blobs')) ? ['-C', src, 'blobs'] : [])], { encoding: 'utf8' });
    if (t.status !== 0) throw err('BACKUP_FAILED', `tar failed: ${t.stderr}`);
  } finally { rmSync(stage, { recursive: true, force: true }); }
  return { file: out, bytes: statSync(out).size };
}

export function restoreRelay(archive: string, dataDir: string) {
  const dst = resolve(dataDir);
  if (existsSync(dst) && readdirSync(dst).length) throw err('DIR_NOT_EMPTY', `${dst} is not empty; restore into a new folder`);
  mkdirSync(dst, { recursive: true });
  const t = spawnSync('tar', ['-xzf', resolve(archive), '-C', dst], { encoding: 'utf8' });
  if (t.status !== 0) throw err('RESTORE_FAILED', `tar failed: ${t.stderr}`);
  const db = new DatabaseSync(join(dst, 'relay.db'), { readOnly: true });
  try { const ok = (db.prepare('PRAGMA integrity_check').get() as any).integrity_check; if (ok !== 'ok') throw err('RESTORE_FAILED', `integrity check: ${ok}`); } finally { db.close(); }
  return relayStats(dst);
}
