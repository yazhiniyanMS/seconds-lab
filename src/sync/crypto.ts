import { generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify, diffieHellman, randomBytes, createCipheriv, createDecipheriv, hkdfSync, scryptSync, createHash, createHmac, type KeyObject } from 'node:crypto';
import { err } from '../core/errors.ts';

/**
 * Cryptographic primitives for sync (docs/ENCRYPTION.md). Node's built-in crypto only:
 * Ed25519 signatures, X25519 key agreement, HKDF-SHA256, AES-256-GCM, scrypt for the recovery key.
 */
export interface DeviceKeys { signPub: string; signPriv: string; kexPub: string; kexPriv: string }

const der = (k: KeyObject, type: 'spki' | 'pkcs8') => k.export({ format: 'der', type }).toString('base64');
export function generateDeviceKeys(): DeviceKeys {
  const s = generateKeyPairSync('ed25519'), x = generateKeyPairSync('x25519');
  return { signPub: der(s.publicKey, 'spki'), signPriv: der(s.privateKey, 'pkcs8'), kexPub: der(x.publicKey, 'spki'), kexPriv: der(x.privateKey, 'pkcs8') };
}
export const pubKey = (b64: string) => createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
export const privKey = (b64: string) => createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' });

export const signB64 = (privB64: string, data: Buffer | string) => sign(null, Buffer.from(data), privKey(privB64)).toString('base64');
export function verifyB64(pubB64: string, data: Buffer | string, sigB64: string): boolean {
  try { return verify(null, Buffer.from(data), pubKey(pubB64), Buffer.from(sigB64, 'base64')); } catch { return false; }
}

/** Shared secret from X25519, expanded with HKDF for a given purpose. */
export function sharedKey(myKexPriv: string, theirKexPub: string, info: string): Buffer {
  const s = diffieHellman({ privateKey: privKey(myKexPriv), publicKey: pubKey(theirKexPub) });
  return Buffer.from(hkdfSync('sha256', s, Buffer.alloc(0), info, 32));
}

export const subkey = (vaultKey: Buffer, info: string) => Buffer.from(hkdfSync('sha256', vaultKey, Buffer.from('brainos-sync-v1'), info, 32));

/** AES-256-GCM. Output: 12-byte nonce | 16-byte tag | ciphertext. AAD binds ciphertext to its context (vault, op id…). */
export function seal(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
export function open(key: Buffer, box: Buffer, aad: string): Buffer {
  if (box.length < 28) throw err('CRYPTO', 'ciphertext too short');
  const d = createDecipheriv('aes-256-gcm', key, box.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(box.subarray(12, 28));
  try { return Buffer.concat([d.update(box.subarray(28)), d.final()]); } catch { throw err('CRYPTO', 'decryption failed (wrong key, tampered or replayed data)'); }
}

export const sha256hex = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
/** Opaque blob id: HMAC so the relay cannot match blobs against known plaintext hashes. */
export const blobId = (vaultKey: Buffer, contentHash: string) => createHmac('sha256', subkey(vaultKey, 'blob-id')).update(contentHash).digest('hex');

// ---------- Recovery key ----------
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** 160-bit recovery key, printed as 8 groups of 4 characters. */
export function newRecoveryKey(): string {
  const b = randomBytes(20);
  let bits = '', out = '';
  for (const x of b) bits += x.toString(2).padStart(8, '0');
  for (let i = 0; i < 160; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{4}/g)!.join('-');
}
export const normalizeRecoveryKey = (k: string) => k.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Key-encryption key from the recovery key (scrypt; salt = vault id). */
export function recoveryKek(recoveryKey: string, vaultId: string): Buffer {
  const k = normalizeRecoveryKey(recoveryKey);
  if (k.length !== 32 || [...k].some((c) => !B32.includes(c))) throw err('VALIDATION', 'Invalid recovery key format');
  return scryptSync(k, `brainos-recovery:${vaultId}`, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}
/** Deterministic Ed25519 "recovery authority" key from the KEK, so the relay can accept recovery-signed enrollments. */
export function recoveryAuthority(kek: Buffer): { pub: string; priv: string } {
  const seed = Buffer.from(hkdfSync('sha256', kek, Buffer.alloc(0), 'recovery-authority', 32));
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const priv = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  return { priv: pkcs8.toString('base64'), pub: der(createPublicKey(priv), 'spki') };
}

/** Short authentication string both devices show during pairing (6 digits from the shared secret). */
export const sas = (shared: Buffer) => String(createHash('sha256').update(shared).update('sas').digest().readUInt32BE(0) % 1_000_000).padStart(6, '0');
