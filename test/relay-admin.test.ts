import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { freshBrain, TMP } from './helpers.ts';
import { createRelay } from '../src/sync/relay.ts';
import { backupRelay, restoreRelay, relayStats } from '../src/sync/relay-admin.ts';
import { setupSync } from '../src/sync/pairing.ts';
import { SyncEngine } from '../src/sync/engine.ts';

test('stats and metrics need the operator token and are absent without one', async () => {
  const r = createRelay({ dataDir: join(TMP, 'rs1'), port: 0, registrationToken: 'op-token' }); const url = await r.listen();
  try {
    assert.equal((await fetch(`${url}/health`)).status, 200);
    assert.equal((await fetch(`${url}/v1/admin/stats`)).status, 403);
    const s: any = await (await fetch(`${url}/v1/admin/stats`, { headers: { authorization: 'Bearer op-token' } })).json();
    assert.deepEqual([s.vaults, s.devices, s.ops], [0, 0, 0]);
    const m = await (await fetch(`${url}/metrics`, { headers: { 'x-relay-token': 'op-token' } })).text();
    assert.match(m, /# TYPE brainos_relay_vaults gauge\nbrainos_relay_vaults 0/);
  } finally { await r.close(); }
  const open = createRelay({ dataDir: join(TMP, 'rs2'), port: 0 }); const u2 = await open.listen();
  try { assert.equal((await fetch(`${u2}/v1/admin/stats`)).status, 404, 'operator endpoints do not exist without a token'); } finally { await open.close(); }
});

test('backup while running, restore into a new folder, move devices to the new relay and keep syncing', async () => {
  const old = createRelay({ dataDir: join(TMP, 'old-relay'), port: 0 }); const oldUrl = await old.listen();
  const b = freshBrain();
  b.vault.write('inbox/raw/before-backup.md', 'written before the backup\n');
  await setupSync(b, oldUrl);
  b.vault.write('inbox/raw/second.md', 'second note\n');
  const e = new SyncEngine(b);
  await e.syncNow();
  const arch = backupRelay(join(TMP, 'old-relay'), join(TMP, 'relay.tar.gz'));
  assert.ok(arch.bytes > 0 && existsSync(arch.file));
  await old.close();
  assert.throws(() => restoreRelay(arch.file, join(TMP, 'old-relay')), /not empty/);
  const st = restoreRelay(arch.file, join(TMP, 'new-relay'));
  assert.equal(st.vaults, 1); assert.ok(st.ops >= 2 && st.blob_bytes > 0);
  assert.deepEqual(relayStats(join(TMP, 'new-relay')).devices, 1);
  const neu = createRelay({ dataDir: join(TMP, 'new-relay'), port: 0 }); const newUrl = await neu.listen();
  try {
    e.setMeta('relay', newUrl);                       // what `brain sync relay <url>` does
    b.vault.write('inbox/raw/after-move.md', 'written after moving the relay\n');
    const rep = await e.syncNow();
    assert.equal(rep.errors.length, 0); assert.ok(rep.pushed >= 1);
    assert.equal(relayStats(join(TMP, 'new-relay')).ops, st.ops + rep.pushed, 'the restored relay accepted and stored the new change');
  } finally { await neu.close(); b.close(); }
});
