import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Vault } from '../src/vault/vault.ts';
import { Brain } from '../src/brain.ts';

/** Each test process gets its own app home so device indexes never collide. */
export const TMP = mkdtempSync(join(tmpdir(), 'brainos-test-'));
process.env.BRAINOS_HOME = join(TMP, 'home');
delete process.env.BRAIN_VAULT;
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

let n = 0;
export function freshBrain(name = 'v'): Brain {
  const dir = join(TMP, `${name}-${n++}`);
  Vault.create(dir, 'Test');
  return Brain.open(dir);
}

export const USER = { by: 'user' as const };

/** Synthetic knowledge set: three unrelated domains so cross-contamination is measurable. */
export function seed(brain: Brain) {
  const p = brain.projects;
  p.create({ slug: 'nexus', name: 'Nexus', description: 'Agent orchestration runtime with provider tool calling' });
  p.create({ slug: 'garden', name: 'Garden', description: 'Vegetable garden planning' });
  p.create({ slug: 'thesis', name: 'Thesis', description: 'Robotics thesis on legged locomotion' });
  const add = (x: any) => brain.neurons.create(x, USER);
  const ids = {
    loop: add({ type: 'decision', title: 'Agent loop retries tool calls three times', content: 'The agent loop retries failed provider tool calls up to three times with exponential backoff before surfacing the error.', project: 'nexus', importance: 4 }),
    provider: add({ type: 'technical', title: 'Provider adapters normalise tool calling', content: 'Each provider adapter converts native tool calling formats into the internal ToolCall structure.', project: 'nexus' }),
    bug: add({ type: 'problem', title: 'Streaming parser drops final chunk', content: 'The SSE streaming parser dropped the final chunk when the provider closed the connection without a trailing newline.', project: 'nexus' }),
    tomato: add({ type: 'fact', title: 'Tomatoes need full sun', content: 'Tomato plants need at least six hours of direct sun per day.', project: 'garden' }),
    compost: add({ type: 'lesson', title: 'Compost needs turning', content: 'Compost piles that are not turned weekly go anaerobic and smell.', project: 'garden' }),
    gait: add({ type: 'concept', title: 'Central pattern generators for gait', content: 'Legged locomotion controllers often use central pattern generators to produce rhythmic gait.', project: 'thesis' }),
    pref: add({ type: 'preference', title: 'Prefer strict TypeScript', content: 'Always enable strict mode in TypeScript projects.', importance: 5 }),
    secret: add({ type: 'fact', title: 'Bank PIN reminder location', content: 'The bank PIN reminder is in the blue notebook.', privacy: 'sensitive' }),
    alice: add({ type: 'person', title: 'Alice Moreno', content: 'Alice is the thesis supervisor; expert in legged robotics.' }),
  };
  return ids;
}
