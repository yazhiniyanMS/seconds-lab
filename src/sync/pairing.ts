import { randomBytes, generateKeyPairSync } from 'node:crypto';
import { writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stringify } from 'yaml';
import { err } from '../core/errors.ts';
import { nowIso } from '../core/ids.ts';
import { Brain } from '../brain.ts';
import { RelayClient } from './client.ts';
import { sharedKey, sas, seal, open, signB64, sha256hex, recoveryKek, recoveryAuthority } from './crypto.ts';
import { abortInit, deviceKeys, selfRecord, vaultKey, storeVaultKey, DeviceRegistry, initSync, type DeviceRecord } from './devices.ts';
import { SyncEngine, enrollmentMessage } from './engine.ts';

/**
 * Pairing, enrollment, revocation and recovery (docs/PAIRING.md).
 * Pairing = short code (expires in 10 min, single use, 5 attempts) + ephemeral X25519 exchange through the relay.
 * Both devices show a 6-digit code derived from the shared secret; the user confirms they match before the existing
 * device releases the vault key (encrypted to the shared secret). A relay that substitutes keys produces mismatching codes.
 */
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ephemeral = () => { const k = generateKeyPairSync('x25519'); return { pub: k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), priv: k.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') }; };
const codeHash = (code: string) => sha256hex(`brainos-pair-v1:${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
const pending = new Map<string, { ephPriv: string; vault: string }>(); // pairing id -> ephemeral private key (memory only)

const dev = (r: DeviceRecord) => ({ id: r.device_id, sign_pub: r.sign_pub, kex_pub: r.kex_pub, name: r.name, type: r.type, os: r.os });
function client(brain: Brain, url?: string) {
  const e = new SyncEngine(brain);
  const relay = url ?? e.meta('relay');
  if (!relay) throw err('NO_RELAY', 'Configure a relay first');
  const k = deviceKeys();
  return { e, c: new RelayClient(relay, brain.vault.meta.vault_id, k.device_id, k.signPriv), relay };
}

/** First device: create the vault key + recovery key and register the vault on a relay. */
export async function setupSync(brain: Brain, relayUrl: string, opts: { deviceType?: string; relayToken?: string } = {}) {
  const r = initSync(brain, opts);
  const vid = brain.vault.meta.vault_id;
  const rec = JSON.parse(brain.vault.read('system/sync/recovery.json'));
  const { e, c } = client(brain, relayUrl);
  try {
    await c.req('POST', '/v1/vaults', { vault_id: vid, device: dev(r.device), recovery_pub: rec.recovery_authority_pub, recovery_box: rec.sealed_vault_key,
    enrollment_sig: signB64(r.authority.priv, enrollmentMessage(vid, dev(r.device))) }, opts.relayToken ? { headers: { 'x-relay-token': opts.relayToken } } : {});
  } catch (x) { abortInit(brain, r.device.device_id); throw x; }
  e.setMeta('relay', relayUrl);
  e.setMeta('recovery_pub', rec.recovery_authority_pub);
  const rep = await e.syncNow();
  return { recoveryKey: r.recoveryKey, device: r.device, first_sync: rep };
}

/** Existing device: open a pairing session. Returns the code and a one-line payload (for a QR code or copy-paste). */
export async function startPairing(brain: Brain) {
  const { e, c, relay } = client(brain);
  e.key();
  const code = Array.from(randomBytes(8), (b) => B32[b % 32]).join('');
  const eph = ephemeral();
  const r = await c.req('POST', c.v('/pair'), { code_hash: codeHash(code), eph_pub: eph.pub });
  pending.set(r.pairing_id, { ephPriv: eph.priv, vault: brain.vault.meta.vault_id });
  const display = `${code.slice(0, 4)}-${code.slice(4)}`;
  const payload = `brainos-pair:v1:${Buffer.from(relay).toString('base64url')}:${brain.vault.meta.vault_id}:${Buffer.from(brain.vault.meta.name).toString('base64url')}:${code}`;
  return { pairing_id: r.pairing_id, code: display, payload, expires_in: r.expires_in };
}

/** Existing device: see whether a device has joined; returns its identity and the confirmation code to compare. */
export async function checkPairing(brain: Brain, pairingId: string) {
  const { c } = client(brain);
  const p = await c.req('GET', c.v(`/pair/${pairingId}`));
  const mine = pending.get(pairingId);
  if (p.status !== 'joined' || !mine) return { status: p.status, joiner: p.joiner };
  return { status: p.status, joiner: p.joiner, sas: sas(sharedKey(mine.ephPriv, p.joiner_eph, 'brainos-pair-sas')) };
}

/** Existing device: after the user confirmed matching codes, enroll the new device and release the vault key to it. */
export async function approvePairing(brain: Brain, pairingId: string, confirmedSas: string) {
  const { e, c } = client(brain);
  const p = await c.req('GET', c.v(`/pair/${pairingId}`));
  const mine = pending.get(pairingId);
  if (!mine || p.status !== 'joined') throw err('VALIDATION', 'Pairing is not waiting for approval (expired, already handled, or started in another process)');
  const expected = sas(sharedKey(mine.ephPriv, p.joiner_eph, 'brainos-pair-sas'));
  if (confirmedSas !== expected) { await c.req('POST', c.v(`/pair/${pairingId}/reject`), {}); pending.delete(pairingId); throw err('SAS_MISMATCH', 'Confirmation codes do not match — pairing rejected (possible interception)'); }
  const k = deviceKeys();
  const j = p.joiner;
  const enrollment_sig = signB64(k.signPriv, enrollmentMessage(brain.vault.meta.vault_id, j));
  // The new device receives the vault key and the trust root (recovery authority public key), authenticated by the
  // SAS-confirmed shared secret, so it can verify every enrollment chain from its first pull.
  const grant = JSON.stringify({ vault_key: e.key().toString('base64'), recovery_pub: e.meta('recovery_pub') ?? JSON.parse(brain.vault.read('system/sync/recovery.json')).recovery_authority_pub });
  const sealed = seal(sharedKey(mine.ephPriv, p.joiner_eph, 'brainos-pair-vault-key'), Buffer.from(grant), `pair:${pairingId}`).toString('base64');
  await c.req('POST', c.v(`/pair/${pairingId}/approve`), { sealed_key: sealed, enrollment_sig });
  new DeviceRegistry(brain).put({ device_id: j.id, name: String(j.name ?? j.id).slice(0, 60), type: String(j.type ?? 'unknown'), os: String(j.os ?? ''), sign_pub: j.sign_pub, kex_pub: j.kex_pub, added: nowIso(), added_by: k.device_id });
  pending.delete(pairingId);
  await e.syncNow(); // publish the registry entry
  return { paired: j.id };
}

/** Prepare an empty folder as a replica of a vault (identity only; content arrives through sync). */
function prepareReplica(dir: string, vaultId: string, name: string) {
  const root = resolve(dir);
  if (existsSync(root) && readdirSync(root).filter((f) => !f.startsWith('.')).length) throw err('DIR_NOT_EMPTY', `Choose an empty folder for the synced vault: ${root}`);
  mkdirSync(join(root, 'system'), { recursive: true });
  writeFileSync(join(root, 'system/vault.yaml'), stringify({ vault_id: vaultId, name, format_version: 1, created: nowIso() }));
  return root;
}

/**
 * New device: join with the pairing payload. `confirm` receives the 6-digit code to show the user and must resolve to
 * true only if it matches the code on the existing device. Then waits for approval and performs the initial sync.
 */
export async function joinPairing(payload: string, dir: string, opts: { deviceType?: string; confirm: (sas: string) => Promise<boolean> | boolean; pollMs?: number; timeoutMs?: number }) {
  const m = /^brainos-pair:v1:([\w-]+):([\w-]+):([\w-]*):([A-Z2-9]{8})$/.exec(payload.trim());
  if (!m) throw err('VALIDATION', 'Not a BrainOS pairing payload');
  const relay = Buffer.from(m[1], 'base64url').toString(), vaultId = m[2], name = Buffer.from(m[3], 'base64url').toString() || 'Vault', code = m[4];
  const root = prepareReplica(dir, vaultId, name);
  const brain = Brain.open(root, { scan: false });
  try {
    const k = deviceKeys();
    const me = selfRecord(opts.deviceType);
    const eph = ephemeral();
    const c = new RelayClient(relay, vaultId, k.device_id, k.signPriv);
    const j = await c.req('POST', '/v1/pair/join', { code_hash: codeHash(code), device: dev(me), eph_pub: eph.pub }, { auth: false });
    if (j.vault_id !== vaultId) throw err('VALIDATION', 'Pairing code belongs to a different vault');
    const shown = sas(sharedKey(eph.priv, j.eph_pub, 'brainos-pair-sas'));
    if (!(await opts.confirm(shown))) throw err('SAS_MISMATCH', 'Pairing cancelled: confirmation codes did not match');
    const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
    let res: any;
    for (;;) {
      res = await c.req('POST', `/v1/pair/result/${j.pairing_id}`, {}, {});
      if (res.status === 'approved') break;
      if (Date.now() > deadline) throw err('TIMEOUT', 'Pairing was not approved in time');
      await new Promise((r) => setTimeout(r, opts.pollMs ?? 1500));
    }
    const grant = JSON.parse(open(sharedKey(eph.priv, j.eph_pub, 'brainos-pair-vault-key'), Buffer.from(res.sealed_key, 'base64'), `pair:${j.pairing_id}`).toString('utf8'));
    storeVaultKey(vaultId, Buffer.from(grant.vault_key, 'base64'));
    const e = new SyncEngine(brain);
    e.setMeta('relay', relay);
    e.setMeta('recovery_pub', grant.recovery_pub);
    const first = await e.pull();   // initial sync before any local scan, so nothing local competes with the vault's files
    const rep = await e.syncNow();
    return { root, device: me.device_id, sas: shown, initial: first, report: rep };
  } finally { brain.close(); }
}

/** Revoke a device: marked revoked in the vault registry (synced) and rejected by the relay from now on. */
export async function revokeDevice(brain: Brain, deviceId: string) {
  const { e, c } = client(brain);
  new DeviceRegistry(brain).revoke(deviceId, deviceKeys().device_id);
  await c.req('POST', c.v(`/devices/${deviceId}/revoke`), {});
  await e.syncNow();
  return { revoked: deviceId };
}

/** Lost every device: rebuild a replica from the relay using only the recovery key. */
export async function recoverFromRelay(relayUrl: string, vaultId: string, recoveryKey: string, dir: string, opts: { deviceType?: string; name?: string } = {}) {
  const kek = recoveryKek(recoveryKey, vaultId);
  const authority = recoveryAuthority(kek);
  const rc = new RelayClient(relayUrl, vaultId, 'recovery', authority.priv);
  const r = await rc.req('GET', rc.v('/recovery'));
  const key = open(kek, Buffer.from(r.recovery_box, 'base64'), `recovery:${vaultId}`);
  const root = prepareReplica(dir, vaultId, opts.name ?? 'Recovered vault');
  const brain = Brain.open(root, { scan: false });
  try {
    storeVaultKey(vaultId, key);
    const k = deviceKeys();
    const me = selfRecord(opts.deviceType ?? 'desktop', 'recovery');
    const c = new RelayClient(relayUrl, vaultId, k.device_id, k.signPriv);
    await c.req('POST', c.v('/devices'), { device: dev(me), enrolled_by: 'recovery', enrollment_sig: signB64(authority.priv, enrollmentMessage(vaultId, dev(me))) });
    const e = new SyncEngine(brain);
    e.setMeta('relay', relayUrl);
    e.setMeta('recovery_pub', authority.pub);
    await e.pull();
    new DeviceRegistry(brain).put(me);
    const rep = await e.syncNow();
    return { root, device: me.device_id, report: rep };
  } finally { brain.close(); }
}

export { vaultKey };
