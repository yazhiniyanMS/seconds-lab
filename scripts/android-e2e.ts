/**
 * Live interop test: desktop (this process) + real relay + the Android sync client running on the JVM
 * (android/app/src/test/.../LiveRelayE2ETest.kt). Usage: node scripts/android-e2e.ts
 * Checks pairing with matching confirmation codes, full initial sync, phone → desktop capture, desktop → phone edit
 * after a phone restart, and that every phone file equals the desktop's.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const TMP = mkdtempSync(join(tmpdir(), 'brainos-android-e2e-'));
process.env.BRAINOS_HOME = join(TMP, 'home');
const { Vault } = await import('../src/vault/vault.ts');
const { Brain } = await import('../src/brain.ts');
const { seedExample } = await import('../src/examples/demo.ts');
const { createRelay } = await import('../src/sync/relay.ts');
const { setupSync, startPairing, checkPairing, approvePairing } = await import('../src/sync/pairing.ts');
const { SyncEngine } = await import('../src/sync/engine.ts');

// `node scripts/android-e2e.ts [ios]`: the same live scenario against the Android (Kotlin) or iOS (Swift) client.
const IOS = process.argv[2] === 'ios';
const ANDROID = fileURLToPath(new URL(IOS ? '../ios/' : '../android/', import.meta.url));
const E2E = join(ANDROID, IOS ? '.build/e2e' : 'app/build/e2e');
rmSync(E2E, { recursive: true, force: true }); mkdirSync(E2E, { recursive: true });

const relay = createRelay({ dataDir: join(TMP, 'relay'), port: 0 });
const url = await relay.listen();
Vault.create(join(TMP, 'desk'), 'E2E Brain');
const b = Brain.open(join(TMP, 'desk'));
seedExample(b);
await setupSync(b, url);
const p = await startPairing(b);

const gradle = (phase: number) => new Promise<void>((res, rej) => {
  writeFileSync(join(E2E, 'config.json'), JSON.stringify({ phase, payload: p.payload, edited_path: 'projects/atlas/STATUS.md' }));
  const [cmd, args] = IOS ? ['swift', ['test', '--filter', 'LiveRelayE2ETests']] : ['./gradlew', [':app:testDebugUnitTest', '--tests', '*LiveRelayE2ETest*', '--console=plain', '-q', '--rerun-tasks']];
  const g = spawn(cmd as string, args as string[], { cwd: ANDROID, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, JAVA_HOME: process.env.JAVA_HOME ?? '/Applications/Android Studio.app/Contents/jbr/Contents/Home' } });
  let log = ''; g.stdout.on('data', (d) => (log += d)); g.stderr.on('data', (d) => (log += d));
  g.on('exit', (c) => (c === 0 ? res() : rej(new Error(`gradle phase ${phase} failed:\n${log.slice(-3000)}`))));
});
const files = (root: string) => { const o: Record<string, string> = {}; const walk = (d: string) => { for (const f of readdirSync(d)) { const a = join(d, f); if (statSync(a).isDirectory()) walk(a); else if (!f.startsWith('.brain-tmp-')) o[relative(root, a)] = createHash('sha256').update(readFileSync(a)).digest('hex'); } }; walk(root); return o; };

// Phase 1: pair (desktop approves only if the codes match), initial sync, phone capture.
const t0 = Date.now();
const phase1 = gradle(1);
let approved = false;
while (!approved) {
  const c = await checkPairing(b, p.pairing_id);
  if (c.status === 'joined' && existsSync(join(E2E, 'phone-sas.txt'))) {
    const phoneSas = readFileSync(join(E2E, 'phone-sas.txt'), 'utf8').trim();
    assert.equal(phoneSas, c.sas, 'both devices show the same confirmation code');
    await approvePairing(b, p.pairing_id, c.sas);
    approved = true;
    console.log(`paired: codes match (${c.sas}), joiner ${c.joiner.name}/${c.joiner.type}`);
  } else await new Promise((r) => setTimeout(r, 300));
  if (Date.now() - t0 > 240_000) throw new Error('pairing timed out');
}
await phase1;
const r1 = JSON.parse(readFileSync(join(E2E, 'result-1.json'), 'utf8'));
const e = new SyncEngine(b);
const back = await e.syncNow();
const cap = join(TMP, 'desk/inbox/raw/2026-12-01-phone-capture.md');
assert.ok(existsSync(cap), 'phone capture reached the desktop');
assert.match(readFileSync(cap, 'utf8'), /test the Android client/);
const desk1 = files(join(TMP, 'desk'));
const mismatched = Object.entries(r1.manifest as Record<string, string>).filter(([f, h]) => desk1[f] !== h && f !== 'system/vault.yaml');
assert.deepEqual(mismatched, [], 'every phone file equals the desktop file');
console.log(`phase 1: phone received ${Object.keys(r1.manifest).length} files (${r1.applied} applied), capture arrived on desktop (desktop applied ${back.applied}, errors ${back.errors.length})`);

// Phase 2: desktop edits a note; a restarted phone pulls it.
const edited = '# Atlas status\n\nEdited on the desktop after pairing.\n';
b.vault.write('projects/atlas/STATUS.md', edited);
await e.syncNow();
await gradle(2);
const r2 = JSON.parse(readFileSync(join(E2E, 'result-2.json'), 'utf8'));
assert.equal(r2.edited, edited, 'desktop edit reached the restarted phone');
console.log(`phase 2: restarted phone applied ${r2.applied} change(s); edited note matches`);
b.close(); await relay.close();
rmSync(TMP, { recursive: true, force: true });
rmSync(E2E, { recursive: true, force: true }); // the live test only runs while this script drives it
console.log(`${IOS ? 'IOS' : 'ANDROID'} E2E OK`);
