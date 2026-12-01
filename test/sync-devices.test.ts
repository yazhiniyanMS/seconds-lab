import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TMP, freshBrain, USER } from './helpers.ts';
import { Brain } from '../src/brain.ts';
import { createRelay } from '../src/sync/relay.ts';
import { setupSync, startPairing, checkPairing, approvePairing, revokeDevice, recoverFromRelay } from '../src/sync/pairing.ts';
import { SyncEngine, compareVV } from '../src/sync/engine.ts';
import { findConflicts } from '../src/sync/sync.ts';
import { RelayClient } from '../src/sync/client.ts';
import { deviceKeys } from '../src/sync/devices.ts';

const HOME_A = process.env.BRAINOS_HOME!, HOME_B = join(TMP, 'home-B'), HOME_C = join(TMP, 'home-C');
const relay = createRelay({ dataDir: join(TMP, 'relay-data') });
const relayUrl = await relay.listen();
after(async () => { await relay.close(); });
/** Run with a given device's app home (each home = a separate installation: own keys, index, device id). */
async function as<T>(home: string, fn: () => Promise<T> | T): Promise<T> { const prev = process.env.BRAINOS_HOME; process.env.BRAINOS_HOME = home; try { return await fn(); } finally { process.env.BRAINOS_HOME = prev; } }

const a = freshBrain('devA');
const n1 = a.neurons.create({ type: 'decision', title: 'Sync uses version vectors', content: 'Per-file version vectors; conflicts produce copies.' }, USER);
let recoveryKey = '';
let bRoot = '';

test('first device: set up encrypted sync on a relay; recovery key issued once', async () => {
  const r = await setupSync(a, relayUrl);
  recoveryKey = r.recoveryKey;
  assert.match(recoveryKey, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
  assert.ok(r.first_sync.pushed > 5);
  assert.ok(!readFileSync(join(a.vault.root, 'system/sync/recovery.json'), 'utf8').includes(recoveryKey), 'recovery key not stored');
});

test('pairing a second installation: matching confirmation codes, vault key transferred, initial sync', async () => {
  const p = await startPairing(a);
  assert.match(p.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  bRoot = join(TMP, 'vault-B');
  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/join-device.ts', import.meta.url)), p.payload, bRoot], { env: { ...process.env, BRAINOS_HOME: HOME_B }, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  const sasB = await new Promise<string>((res) => child.stdout.on('data', (d) => { out += d; const m = /SAS (\d{6})/.exec(out); if (m) res(m[1]); }));
  const chk = await checkPairing(a, p.pairing_id);
  assert.equal(chk.status, 'joined');
  assert.equal(chk.sas, sasB, 'both devices show the same confirmation code');
  assert.equal(chk.joiner.type, 'phone');
  await assert.rejects(approvePairing(a, p.pairing_id, '000000'.replace(/./g, (c, i) => String((Number(sasB[i]) + 1) % 10))), /do not match/);
  // A wrong code rejects the pairing; start again and approve correctly.
  child.stdin.write('yes\n');
  const code = await new Promise<number>((res) => child.on('exit', res));
  assert.notEqual(code, 0, 'rejected pairing does not deliver the key');
  bRoot = join(TMP, 'vault-B2');
  const p2 = await startPairing(a);
  const child2 = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/join-device.ts', import.meta.url)), p2.payload, bRoot], { env: { ...process.env, BRAINOS_HOME: HOME_B }, stdio: ['pipe', 'pipe', 'inherit'] });
  let out2 = '';
  const sas2 = await new Promise<string>((res) => child2.stdout.on('data', (d) => { out2 += d; const m = /SAS (\d{6})/.exec(out2); if (m) res(m[1]); }));
  assert.equal((await checkPairing(a, p2.pairing_id)).sas, sas2);
  await approvePairing(a, p2.pairing_id, sas2);
  child2.stdin.write('yes\n');
  assert.equal(await new Promise<number>((res) => child2.on('exit', res)), 0);
  const result = JSON.parse(/RESULT (.*)/.exec(out2)![1]);
  assert.ok(result.applied > 5); assert.deepEqual(result.errors, []);
  const b = await as(HOME_B, () => Brain.open(bRoot));
  assert.equal(b.vault.meta.vault_id, a.vault.meta.vault_id);
  assert.equal((await b.search.search('version vectors')).hits[0]?.ref, n1.id, 'B can search A\'s memories after initial sync');
  assert.ok(!readdirSync(bRoot).some((f) => f.endsWith('.db')), 'no database files in the synced vault');
  b.close();
  await assert.rejects(approvePairing(a, p2.pairing_id, sas2), /not waiting/, 'pairing codes are single-use');
});

test('bidirectional, offline and incremental sync', async () => {
  const sa = new SyncEngine(a);
  const nA = a.neurons.create({ type: 'fact', title: 'Created on A', content: 'from A' }, USER);
  await sa.syncNow();
  await as(HOME_B, async () => {
    const b = Brain.open(bRoot); const sb = new SyncEngine(b);
    const r = await sb.syncNow();
    assert.ok(r.applied >= 1);
    assert.equal(b.neurons.get(nA.id).title, 'Created on A');
    // Offline on B: several changes, no network until later.
    b.neurons.create({ type: 'fact', title: 'Created on B offline', content: 'from B' }, USER);
    writeFileSync(join(bRoot, 'knowledge', 'b-note.md'), '# Note from B\n');
    assert.ok(sb.scanLocal().changes >= 2);
    assert.ok(sb.status().pending >= 2, 'changes wait in the durable outbox');
    const r2 = await sb.syncNow();
    assert.ok(r2.pushed >= 2);
    assert.equal(sb.status().pending, 0);
    b.close();
  });
  const r = await sa.syncNow();
  assert.ok(r.applied >= 2);
  assert.ok(existsSync(join(a.vault.root, 'knowledge', 'b-note.md')));
  assert.equal((await a.search.search('created on B offline')).hits[0]?.title, 'Created on B offline');
  // Incremental: one change → one op, nothing else transferred.
  a.neurons.update(nA.id, { content: 'from A, edited' }, USER);
  const inc = await sa.syncNow();
  assert.equal(inc.pushed, 2, 'the edited neuron and its history snapshot only');
});

test('concurrent edits never lose data: conflict copy on both devices, detectable and resolvable', async () => {
  const sa = new SyncEngine(a);
  await sa.syncNow();
  await as(HOME_B, async () => { const b = Brain.open(bRoot); await new SyncEngine(b).syncNow(); b.close(); });
  const p = join('knowledge', 'shared.md');
  writeFileSync(join(a.vault.root, p), '# Shared\nbase\n'); await sa.syncNow();
  await as(HOME_B, async () => { const b = Brain.open(bRoot); await new SyncEngine(b).syncNow(); b.close(); });
  writeFileSync(join(a.vault.root, p), '# Shared\nedited on A\n'); await sa.syncNow();
  await as(HOME_B, async () => {
    const b = Brain.open(bRoot); const sb = new SyncEngine(b);
    writeFileSync(join(bRoot, p), '# Shared\nedited on B\n');
    const r = await sb.syncNow();
    assert.deepEqual(r.conflicts, [p]);
    assert.equal(findConflicts(b).filter((c) => c.kind === 'file').length, 1, 'conflict is detectable');
    b.close();
  });
  await sa.syncNow();
  await as(HOME_B, async () => { const b = Brain.open(bRoot); await new SyncEngine(b).syncNow(); b.close(); });
  await sa.syncNow();
  // Both devices converge on identical files and both versions survive (one as the main file, one as the copy).
  const files = (root: string) => readdirSync(join(root, 'knowledge')).filter((f) => f.startsWith('shared')).sort();
  assert.deepEqual(files(a.vault.root), files(bRoot));
  assert.equal(files(a.vault.root).length, 2);
  for (const f of files(a.vault.root)) assert.equal(readFileSync(join(a.vault.root, 'knowledge', f), 'utf8'), readFileSync(join(bRoot, 'knowledge', f), 'utf8'), f);
  const all = files(a.vault.root).map((f) => readFileSync(join(a.vault.root, 'knowledge', f), 'utf8')).join('\n');
  assert.match(all, /edited on A/); assert.match(all, /edited on B/);
  // Quiescent: another round moves nothing.
  const q = await sa.syncNow();
  assert.equal(q.pushed + q.applied, 0);
});

test('deletions and binary attachments sync; version vectors order correctly', async () => {
  assert.equal(compareVV({ a: 2, b: 1 }, { a: 1, b: 1 }), 'ahead');
  assert.equal(compareVV({ a: 1 }, { b: 1 }), 'concurrent');
  const sa = new SyncEngine(a);
  const bin = Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 256));
  mkdirSync(join(a.vault.root, 'attachments'), { recursive: true });
  writeFileSync(join(a.vault.root, 'attachments', 'diagram.png'), bin);
  writeFileSync(join(a.vault.root, 'knowledge', 'temp.md'), 'temp');
  await sa.syncNow();
  await as(HOME_B, async () => { const b = Brain.open(bRoot); await new SyncEngine(b).syncNow(); assert.deepEqual(readFileSync(join(bRoot, 'attachments', 'diagram.png')), bin); b.close(); });
  a.vault.softDelete('knowledge/temp.md'); await sa.syncNow();
  await as(HOME_B, async () => { const b = Brain.open(bRoot); await new SyncEngine(b).syncNow(); assert.ok(!existsSync(join(bRoot, 'knowledge', 'temp.md'))); assert.ok(readdirSync(join(bRoot, 'archive', 'deleted')).length > 0, 'soft delete moved, not lost'); b.close(); });
});

test('the relay stores only ciphertext: no titles, paths or content in its database or blobs', () => {
  const dir = join(TMP, 'relay-data');
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
  walk(dir);
  const all = Buffer.concat(files.map((f) => readFileSync(f)));
  for (const s of ['Sync uses version vectors', 'Created on B offline', 'knowledge/shared.md', 'edited on A', 'decision', 'vault.yaml']) assert.ok(!all.includes(Buffer.from(s)), `relay contains "${s}"`);
});

test('tampering and replay are rejected', async () => {
  const sa = new SyncEngine(a);
  await sa.syncNow();
  const before = (relay.db.prepare('SELECT MAX(rseq) m FROM ops').get() as any).m;
  writeFileSync(join(a.vault.root, 'knowledge', 'tamper.md'), 'original');
  await sa.syncNow();
  // Flip a bit in every op of that round (the relay cannot tell which op is which file — paths are encrypted).
  for (const row of relay.db.prepare('SELECT rseq, sealed FROM ops WHERE rseq > ?').all(before) as any[]) {
    const bad = Buffer.from(row.sealed, 'base64'); bad[40] ^= 1;
    relay.db.prepare('UPDATE ops SET sealed = ? WHERE rseq = ?').run(bad.toString('base64'), row.rseq);
  }
  await as(HOME_B, async () => {
    const b = Brain.open(bRoot); const r = await new SyncEngine(b).syncNow();
    assert.ok(r.errors.some((e) => /invalid signature|decryption failed/.test(e)), r.errors.join('; '));
    assert.ok(!existsSync(join(bRoot, 'knowledge', 'tamper.md')), 'tampered change not applied');
    b.close();
  });
  // Replay a captured signed request.
  const k = deviceKeys();
  const path = `/v1/vaults/${a.vault.meta.vault_id}/devices`;
  const hdr = RelayClient.authHeader('GET', path, Buffer.alloc(0), k.device_id, k.signPriv);
  assert.equal((await fetch(relayUrl + path, { headers: { authorization: hdr } })).status, 200);
  assert.equal((await fetch(relayUrl + path, { headers: { authorization: hdr } })).status, 401, 'same nonce twice is refused');
});

test('revocation: a revoked device can no longer sync', async () => {
  const bId = await as(HOME_B, () => deviceKeys().device_id);
  await revokeDevice(a, bId);
  assert.equal(new SyncEngine(a).status().devices.find((d) => d.device_id === bId)?.revoked, true);
  await as(HOME_B, async () => { const b = Brain.open(bRoot); await assert.rejects(new SyncEngine(b).syncNow(), /revoked|403/); b.close(); });
});

test('recovery: with only the relay URL and the recovery key, a new installation rebuilds the vault', async () => {
  const sa = new SyncEngine(a); await sa.syncNow();
  const vid = a.vault.meta.vault_id;
  await as(HOME_C, async () => {
    await assert.rejects(recoverFromRelay(relayUrl, vid, 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', join(TMP, 'vault-wrong')), /RELAY|signature|decryption|403|401/);
    const r = await recoverFromRelay(relayUrl, vid, recoveryKey.toLowerCase(), join(TMP, 'vault-C'));
    assert.ok(r.report.errors.length === 0 || r.report.errors.every((e) => /rejected/.test(e)));
    const c = Brain.open(r.root);
    assert.equal(c.neurons.get(n1.id).title, 'Sync uses version vectors');
    assert.ok(new SyncEngine(c).status().devices.some((d) => d.self));
    c.close();
  });
});
