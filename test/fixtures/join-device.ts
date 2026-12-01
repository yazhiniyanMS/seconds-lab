/** Child process = a separate installation joining a vault. Prints the confirmation code, waits for "yes" on stdin. */
import { createInterface } from 'node:readline';
const { joinPairing } = await import('../../src/sync/pairing.ts');
const [payload, dir] = process.argv.slice(2);
const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
const r = await joinPairing(payload, dir, { deviceType: 'phone', pollMs: 100, timeoutMs: 20_000,
  confirm: async (sas) => { console.log(`SAS ${sas}`); const l = await lines.next(); return l.value === 'yes'; } });
console.log(`RESULT ${JSON.stringify({ root: r.root, device: r.device, applied: r.initial.applied, errors: r.initial.errors })}`);
rl.close();
