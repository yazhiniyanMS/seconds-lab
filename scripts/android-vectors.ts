/** Test vectors from the desktop implementation for the Android port (android/app/src/test/resources/vectors.json). */
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { generateDeviceKeys, signB64, sharedKey, subkey, seal, blobId, sas, sha256hex } from '../src/sync/crypto.ts';
import { conflictName, enrollmentMessage } from '../src/sync/engine.ts';

const a = generateDeviceKeys(), b = generateDeviceKeys();
const msg = 'GET\n/v1/vaults/v_x/ops?after=0&limit=200\n1700000000000\n00112233445566778899aabb\n' + sha256hex('');
const vaultKey = createHash('sha256').update('vector vault key').digest();
const shared = sharedKey(a.kexPriv, b.kexPub, 'brainos-pair-sas');
const dev = { id: 'dev_abc123', sign_pub: b.signPub, kex_pub: b.kexPub };
const v = {
  a, b, msg, sig: signB64(a.signPriv, msg),
  shared_sas_hex: shared.toString('hex'), shared_rev_hex: sharedKey(b.kexPriv, a.kexPub, 'brainos-pair-sas').toString('hex'), sas: sas(shared),
  vault_key_b64: vaultKey.toString('base64'), subkey_ops_hex: subkey(vaultKey, 'ops').toString('hex'), subkey_blobs_hex: subkey(vaultKey, 'blobs').toString('hex'),
  blob_id: blobId(vaultKey, sha256hex('hello')),
  box_b64: seal(subkey(vaultKey, 'ops'), Buffer.from('{"path":"inbox/raw/x.md"}'), 'v_x:op:dev_a:1').toString('base64'), box_aad: 'v_x:op:dev_a:1', box_plain: '{"path":"inbox/raw/x.md"}',
  code_hash: createHash('sha256').update('brainos-pair-v1:ABCD2345').digest('hex'),
  enroll: { vault: 'v_x', dev, sig: signB64(a.signPriv, enrollmentMessage('v_x', dev)) },
  conflict_names: [['notes/a.md', '2026-12-01T14:03:09.123Z', 'dev_01m8ryway0e67chhhf07'], ['projects/x/STATUS', '2026-01-02T03:04:05.000Z', 'dev_zz']].map(([p, at, d]) => ({ p, at, d, out: conflictName(p, at, d) })),
};
writeFileSync('android/app/src/test/resources/vectors.json', JSON.stringify(v, null, 1));
console.log('wrote vectors');
