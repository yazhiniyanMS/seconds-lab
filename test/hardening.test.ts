import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readdirSync, existsSync, chmodSync, statSync, readFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { freshBrain, USER, TMP } from './helpers.ts';
import { Brain } from '../src/brain.ts';
import { Vault } from '../src/vault/vault.ts';
import { indexDir, secretFile, appHome } from '../src/vault/home.ts';
import { parseFrontmatter } from '../src/core/frontmatter.ts';
import { doctor } from '../src/health/doctor.ts';

test('a corrupt index is moved aside and rebuilt from the vault on open; nothing is lost', async () => {
  const b = freshBrain();
  const n = b.neurons.create({ type: 'fact', title: 'Kettle descaling', content: 'Descale the kettle monthly with citric acid.' }, USER);
  const root = b.vault.root, dir = indexDir(b.vault.meta.vault_id);
  b.close();
  writeFileSync(join(dir, 'index.db'), Buffer.alloc(8192, 0x41)); // garbage, not a database
  for (const s of ['-wal', '-shm']) if (existsSync(join(dir, `index.db${s}`))) writeFileSync(join(dir, `index.db${s}`), '');
  const b2 = Brain.open(root);
  assert.ok(b2.indexRecovered, 'recovery reported');
  assert.ok(readdirSync(dir).some((f) => f.startsWith('index.db.corrupt-')), 'old file kept, not deleted');
  assert.equal(b2.neurons.get(n.id).title, 'Kettle descaling');
  assert.ok(JSON.stringify((await b2.search.search('descale kettle')).hits[0]).includes(n.id), 'searchable again');
  const r = doctor(b2);
  assert.equal(r.checks.find((c) => c.check === 'index' && c.status === 'fixed')?.status, 'fixed');
  b2.close();
});

test('sync state written inside index.db by 0.7 moves to sync.db, and survives an index rebuild', () => {
  const b = freshBrain();
  const dir = indexDir(b.vault.meta.vault_id);
  // Simulate a 0.7 install: state in the index's v6 tables, no sync.db.
  b.db.prepare(`INSERT INTO sync_meta(key, value) VALUES ('relay', 'https://relay.example')`).run();
  b.db.prepare(`INSERT INTO sync_state(path, hash, size, mtime, vv, deleted, updated) VALUES ('a.md', 'h', 1, 1, '{"dev_x":3}', 0, 'now')`).run();
  b.db.prepare(`INSERT INTO sync_ops(op_id, device, seq, path, hash, size, vv, deleted, at, direction, status) VALUES ('o1','dev_x',3,'a.md','h',1,'{}',0,'now','out','pending')`).run();
  assert.equal((b.syncDb.prepare(`SELECT value FROM sync_meta WHERE key = 'relay'`).get() as any).value, 'https://relay.example');
  assert.equal((b.syncDb.prepare(`SELECT COUNT(*) c FROM sync_ops WHERE status = 'pending'`).get() as any).c, 1);
  assert.equal((b.db.prepare('SELECT COUNT(*) c FROM sync_state').get() as any).c, 0, 'moved, not duplicated');
  const root = b.vault.root; b.close();
  writeFileSync(join(dir, 'index.db'), 'not a database at all, definitely not');
  const b2 = Brain.open(root);
  assert.ok(b2.indexRecovered);
  assert.equal((b2.syncDb.prepare(`SELECT vv FROM sync_state WHERE path = 'a.md'`).get() as any).vv, '{"dev_x":3}', 'version vectors survive');
  b2.close();
});

test('doctor reports and safely fixes interrupted writes, loose key permissions and index drift', { skip: process.platform === 'win32' }, () => {
  const b = freshBrain();
  writeFileSync(join(b.vault.root, 'inbox', '.brain-tmp-note.md.abcd1234'), 'half written');
  const f = secretFile('doctor-test-key'); writeFileSync(f, 'x'); chmodSync(f, 0o644);
  // Index drift: a note written behind the indexer's back.
  for (let i = 0; i < 6; i++) writeFileSync(join(b.vault.root, 'inbox', `outside-${i}.md`), `# Outside ${i}\n`);
  const r = doctor(b);
  const by = (k: string) => r.checks.find((c) => c.check === k)!;
  assert.equal(by('interrupted-writes').status, 'warn');
  assert.equal(by('secret-permissions').status, 'error'); assert.equal(r.ok, false);
  assert.equal(by('index-coverage').status, 'warn');
  assert.equal(by('backup').status, 'warn');
  // Make the temp file old enough to be considered abandoned.
  const old = new Date(Date.now() - 3600_000); utimesSync(join(b.vault.root, 'inbox', '.brain-tmp-note.md.abcd1234'), old, old);
  const r2 = doctor(b, { fix: true });
  assert.equal(r2.checks.find((c) => c.check === 'interrupted-writes')!.status, 'fixed');
  assert.equal(r2.checks.find((c) => c.check === 'secret-permissions')!.status, 'fixed');
  assert.equal(statSync(f).mode & 0o777, 0o600);
  assert.equal(r2.checks.find((c) => c.check === 'index-coverage')!.status, 'fixed');
  assert.equal(doctor(b).ok, true);
  b.close();
});

test('killing the process in the middle of many writes never leaves a partial note', { timeout: 60_000 }, async () => {
  const dir = join(TMP, 'crash-vault');
  Vault.create(dir, 'Crash');
  const script = `
    const { Brain } = await import(${JSON.stringify(new URL('../src/brain.ts', import.meta.url).href)});
    const b = Brain.open(${JSON.stringify(dir)});
    const big = 'x'.repeat(150_000);
    console.log('ready');
    for (let i = 0; ; i++) b.neurons.create({ type: 'fact', title: 'Note ' + i, content: big + i }, { by: 'user' });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, BRAINOS_HOME: appHome() }, stdio: ['ignore', 'pipe', 'inherit'] });
  let alive = true;
  const exited = new Promise((r) => child.on('exit', () => { alive = false; r(null); }));
  await new Promise<void>((res, rej) => { child.stdout!.on('data', (d) => { if (String(d).includes('ready')) res(); }); exited.then(() => rej(new Error('writer exited before it was ready'))); });
  await new Promise((r) => setTimeout(r, 700));
  assert.ok(alive, 'writer was still writing when killed');
  child.kill('SIGKILL');
  await exited;
  const v = Vault.open(dir);
  const notes = v.listFiles('').filter((f) => !f.dir && f.path.endsWith('.md') && f.path.startsWith('brain/') && f.path !== 'brain/index.md');
  assert.ok(notes.length > 3, `wrote ${notes.length} notes before the kill`);
  for (const n of notes) { const { data, body } = parseFrontmatter<any>(readFileSync(join(dir, n.path), 'utf8')); assert.ok(data.id && body.length >= 150_000, `${n.path} complete`); }
  const b = Brain.open(dir);
  assert.equal(doctor(b).checks.find((c) => c.check === 'index')!.status, 'ok');
  b.close();
});

test('relay: registration token gates new vaults, and a rejected registration cannot squat the vault id', async () => {
  const { createRelay } = await import('../src/sync/relay.ts');
  const { setupSync } = await import('../src/sync/pairing.ts');
  const relay = createRelay({ dataDir: join(TMP, 'relay-token'), port: 0, registrationToken: 'tok-123' });
  const url = await relay.listen();
  try {
    const b = freshBrain();
    await assert.rejects(setupSync(b, url), /REGISTRATION_CLOSED|registration token/);
    await assert.rejects(setupSync(b, url, { relayToken: 'wrong' }), /REGISTRATION_CLOSED|registration token/);
    // Forged registration: valid device signature, enrollment not signed by the recovery authority.
    const { RelayClient } = await import('../src/sync/client.ts');
    const { deviceKeys } = await import('../src/sync/devices.ts');
    const k = deviceKeys(), vid = b.vault.meta.vault_id;
    const c = new RelayClient(url, vid, k.device_id, k.signPriv);
    await assert.rejects(c.req('POST', '/v1/vaults', { vault_id: vid, device: { id: k.device_id, sign_pub: k.signPub, kex_pub: k.kexPub }, recovery_pub: k.signPub, enrollment_sig: 'AAAA' }, { headers: { 'x-relay-token': 'tok-123' } }), /VALIDATION|recovery authority/);
    const r = await setupSync(b, url, { relayToken: 'tok-123' }); // the real owner can still register the same id
    assert.ok(r.recoveryKey);
    b.close();
  } finally { await relay.close(); }
});
