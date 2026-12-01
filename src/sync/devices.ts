import { existsSync, readFileSync, writeFileSync, chmodSync, readdirSync, mkdirSync, unlinkSync } from 'node:fs';
import { hostname, platform, release } from 'node:os';
import { randomBytes } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { join } from 'node:path';
import { secretFile, deviceConfig, appHome } from '../vault/home.ts';
import { err } from '../core/errors.ts';
import { nowIso } from '../core/ids.ts';
import { generateDeviceKeys, newRecoveryKey, recoveryKek, recoveryAuthority, seal, open, type DeviceKeys } from './crypto.ts';
import type { Brain } from '../brain.ts';
import { VERSION } from '../version.ts';

/**
 * Device identity and vault membership (docs/SYNC_ARCHITECTURE.md).
 * - Private keys and the vault key live only in ~/.brainos/secrets (0600), never in the vault.
 * - The vault holds a public device registry (system/devices/*.yaml) and the recovery-wrapped vault key
 *   (system/sync/recovery.json) — both safe to sync because they contain no usable secret without the recovery key.
 */
export interface DeviceRecord { device_id: string; name: string; type: string; os: string; sign_pub: string; kex_pub: string; added: string; added_by: string; revoked?: boolean; revoked_at?: string; revoked_by?: string; app_version?: string }

const writeSecret = (path: string, data: string) => { writeFileSync(path, data, { mode: 0o600 }); chmodSync(path, 0o600); };

export function deviceKeys(): DeviceKeys & { device_id: string } {
  const p = secretFile('device-keys.json');
  const id = deviceConfig().device_id;
  if (existsSync(p)) { const k = JSON.parse(readFileSync(p, 'utf8')); if (k.device_id === id) return k; }
  const k = { device_id: id, ...generateDeviceKeys() };
  writeSecret(p, JSON.stringify(k));
  return k;
}

export function selfRecord(type = 'desktop', addedBy?: string): DeviceRecord {
  const k = deviceKeys(), cfg = deviceConfig();
  return { device_id: k.device_id, name: cfg.device_name ?? hostname(), type, os: `${platform()} ${release()}`, sign_pub: k.signPub, kex_pub: k.kexPub, added: nowIso(), added_by: addedBy ?? k.device_id, app_version: VERSION };
}

const vkPath = (vaultId: string) => { mkdirSync(join(appHome(), 'secrets', 'vault-keys'), { recursive: true, mode: 0o700 }); return secretFile(join('vault-keys', `${vaultId.replace(/[^\w-]/g, '')}.key`)); };
export function vaultKey(vaultId: string): Buffer | null { const p = vkPath(vaultId); return existsSync(p) ? Buffer.from(readFileSync(p, 'utf8').trim(), 'base64') : null; }
export function storeVaultKey(vaultId: string, key: Buffer) { writeSecret(vkPath(vaultId), key.toString('base64')); }

export class DeviceRegistry {
  brain: Brain;
  constructor(brain: Brain) { this.brain = brain; }
  list(): DeviceRecord[] {
    const dir = this.brain.vault.path('system/devices');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.yaml')).map((f) => parse(readFileSync(join(dir, f), 'utf8')) as DeviceRecord).sort((a, b) => a.added.localeCompare(b.added));
  }
  get(id: string): DeviceRecord | undefined { return this.list().find((d) => d.device_id === id); }
  put(d: DeviceRecord) {
    if (!/^dev_[a-z0-9]+$/.test(d.device_id)) throw err('VALIDATION', 'bad device id');
    this.brain.vault.write(`system/devices/${d.device_id}.yaml`, stringify(d));
  }
  /** Mark a device revoked. Its record stays (history); sync rejects its future changes. */
  revoke(id: string, by: string) {
    const d = this.get(id);
    if (!d) throw err('NOT_FOUND', `No device ${id}`);
    if (id === by) throw err('VALIDATION', 'A device cannot revoke itself; use another device');
    this.put({ ...d, revoked: true, revoked_at: nowIso(), revoked_by: by });
  }
  rename(id: string, name: string) { const d = this.get(id); if (!d) throw err('NOT_FOUND', `No device ${id}`); this.put({ ...d, name: name.slice(0, 60) }); }
  isActive(id: string) { const d = this.get(id); return !!d && !d.revoked; }
}

/**
 * First-time sync setup on this device: creates the vault key, registers this device, and wraps the vault key with a
 * new recovery key. Returns the recovery key exactly once (it is not stored anywhere).
 */
export function initSync(brain: Brain, opts: { deviceType?: string } = {}): { recoveryKey: string; device: DeviceRecord; authority: { pub: string; priv: string } } {
  const vid = brain.vault.meta.vault_id;
  if (vaultKey(vid)) throw err('EXISTS', 'Sync is already initialised on this device');
  if (brain.vault.exists('system/sync/recovery.json')) throw err('EXISTS', 'This vault already has a sync key. Pair this device or use the recovery key.');
  const key = randomBytes(32);
  storeVaultKey(vid, key);
  const reg = new DeviceRegistry(brain);
  const device = selfRecord(opts.deviceType);
  reg.put(device);
  const recoveryKey = newRecoveryKey();
  const kek = recoveryKek(recoveryKey, vid);
  brain.vault.write('system/sync/recovery.json', JSON.stringify({ version: 1, kdf: 'scrypt-N32768-r8-p1', vault_id: vid, sealed_vault_key: seal(kek, key, `recovery:${vid}`).toString('base64'),
    recovery_authority_pub: recoveryAuthority(kek).pub, created: nowIso() }, null, 1));
  brain.indexer.scan();
  return { recoveryKey, device, authority: recoveryAuthority(kek) };
}

/**
 * Undo an initSync whose relay registration failed, so setup can simply be retried. Only removes what initSync just
 * created on this device (the vault key, recovery data and this device's registry entry); the vault key was never sent.
 */
export function abortInit(brain: Brain, deviceId: string) {
  const vid = brain.vault.meta.vault_id;
  for (const p of [vkPath(vid), brain.vault.path('system/sync/recovery.json'), brain.vault.path(`system/devices/${deviceId}.yaml`)]) { try { unlinkSync(p); } catch { /* not there */ } }
  brain.indexer.scan();
}

/** Restore the vault key on this device from the recovery key (e.g. after losing every device). */
export function recoverVaultKey(brain: Brain, recoveryKey: string): Buffer {
  const vid = brain.vault.meta.vault_id;
  if (!brain.vault.exists('system/sync/recovery.json')) throw err('NOT_FOUND', 'This vault has no recovery data');
  const r = JSON.parse(brain.vault.read('system/sync/recovery.json'));
  const key = open(recoveryKek(recoveryKey, vid), Buffer.from(r.sealed_vault_key, 'base64'), `recovery:${vid}`);
  storeVaultKey(vid, key);
  return key;
}
