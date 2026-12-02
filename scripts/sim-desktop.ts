/**
 * Plays "your computer" for manual device testing (emulator/simulator/phone): relay on :7961, an example vault with
 * sync set up, a pairing payload in <dir>/payload.txt, the joiner's confirmation code in <dir>/sas.txt, and approval
 * when <dir>/approve exists. Also prints desktop-side files after each sync. Usage: node scripts/sim-desktop.ts <dir>
 */
import { mkdirSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const dir = resolve(process.argv[2] ?? 'sim'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
process.env.BRAINOS_HOME = join(dir, 'home');
const { Vault } = await import('../src/vault/vault.ts'); const { Brain } = await import('../src/brain.ts');
const { seedExample } = await import('../src/examples/demo.ts'); const { createRelay } = await import('../src/sync/relay.ts');
const { setupSync, startPairing, checkPairing, approvePairing } = await import('../src/sync/pairing.ts'); const { SyncEngine } = await import('../src/sync/engine.ts');
const relay = createRelay({ dataDir: join(dir, 'relay'), port: 7961 }); const url = await relay.listen();
Vault.create(join(dir, 'desk'), 'Desk'); const b = Brain.open(join(dir, 'desk')); seedExample(b); await setupSync(b, url);
const p = await startPairing(b); writeFileSync(join(dir, 'payload.txt'), p.payload); console.log('payload ready:', p.payload);
const e = new SyncEngine(b); let done = false;
setInterval(async () => {
  try {
    if (!done) { const c = await checkPairing(b, p.pairing_id); if (c.status === 'joined') { writeFileSync(join(dir, 'sas.txt'), c.sas!); if (existsSync(join(dir, 'approve'))) { await approvePairing(b, p.pairing_id, c.sas!); done = true; console.log('approved', c.joiner.name); } } }
    else { const r = await e.syncNow(); if (r.applied) console.log('desktop pulled', r.applied, 'change(s):', JSON.stringify(readFileSync(join(dir, 'desk/inbox/raw'), { flag: 'r' }).length)); }
  } catch (err) { if (!/EISDIR|ENOENT/.test(String(err))) console.log('tick:', (err as Error).message); }
}, 1500);
