/**
 * Creates an example vault with a realistic small dataset: `node examples/create-demo-vault.ts <dir>`.
 * Everything here is fictional sample data.
 */
import { resolve } from 'node:path';
import { Vault } from '../src/vault/vault.ts';
import { Brain } from '../src/brain.ts';
import { createHandoff } from '../src/projects/handoff.ts';

const dir = resolve(process.argv[2] ?? 'demo-vault');
Vault.create(dir, 'Demo Brain');
const b = Brain.open(dir);
const U = { by: 'user' as const };
const add = (x: any) => b.neurons.create(x, U);

b.projects.create({ slug: 'atlas', name: 'Atlas', description: 'Self-hosted photo library with on-device face clustering', stack: ['rust', 'sqlite', 'swiftui'], goals: ['Replace cloud photo storage'] });
b.projects.create({ slug: 'walker', name: 'Walker', description: 'Quadruped robot gait research', stack: ['python', 'mujoco'] });
const me = add({ type: 'identity', title: 'Works as an independent software engineer', importance: 5 });
const p1 = add({ type: 'preference', title: 'Prefer small, reviewable commits', content: 'Keep commits focused on one change with a descriptive message.', importance: 5 });
const p2 = add({ type: 'preference', title: 'Prefer local-first tools', content: 'Choose tools that work offline and store data in open formats.', importance: 4 });
const mira = add({ type: 'person', title: 'Mira Okafor', content: 'Robotics researcher; co-supervises the Walker project. Expert in CPG-based locomotion.' });
const goal = add({ type: 'goal', title: 'Publish the Walker gait paper', content: 'Submit to a robotics conference by spring.', importance: 5, links: [{ rel: 'related_to', to: mira.id }] });
const d1 = add({ type: 'decision', title: 'Store photo metadata in SQLite, originals on disk', content: 'Originals stay as files in a date folder tree; SQLite holds metadata and face embeddings. Alternatives: Postgres (too heavy), sidecar JSON (slow queries).', project: 'atlas', importance: 5 });
const d2 = add({ type: 'decision', title: 'Run face clustering on-device with Core ML', content: 'No photos leave the device. Cloud vision APIs were rejected for privacy.', project: 'atlas', importance: 4, links: [{ rel: 'supports', to: p2.id }] });
const bug = add({ type: 'problem', title: 'Thumbnail cache grows without bound', content: 'The thumbnail cache never evicts; 40 GB after importing 200k photos.', project: 'atlas' });
const fix = add({ type: 'solution', title: 'Size-capped LRU thumbnail cache', content: 'Cap cache at 5 GB, evict least-recently-viewed thumbnails.', project: 'atlas', links: [{ rel: 'solves', to: bug.id }] });
const lesson = add({ type: 'lesson', title: 'Benchmark imports with a realistic library size', content: 'Bugs like unbounded caches only show up at 100k+ items.', project: 'atlas', links: [{ rel: 'learned_from', to: bug.id }] });
const cpg = add({ type: 'concept', title: 'Central pattern generator', content: 'Neural oscillator network producing rhythmic gait without sensory feedback.', project: 'walker', links: [{ rel: 'related_to', to: mira.id }] });
add({ type: 'decision', title: 'Simulate in MuJoCo before hardware', content: 'All gait controllers are validated in MuJoCo with domain randomisation before running on the robot.', project: 'walker', importance: 4, links: [{ rel: 'supports', to: goal.id }, { rel: 'depends_on', to: cpg.id }] });
add({ type: 'fact', title: 'Robot leg motors are rated 12 Nm peak', project: 'walker', source: 'datasheet', confidence: 0.95 });
b.projects.updateTask('atlas', { add: 'Implement LRU eviction for thumbnails' });
b.projects.updateTask('atlas', { add: 'Import benchmark with 200k photos' });
b.projects.updateTask('walker', { add: 'Tune CPG coupling weights in simulation' });
b.projects.setStatus('atlas', 'Import pipeline works for 200k photos. Thumbnail cache eviction is the current focus.', ['Ship LRU eviction', 'Re-run import benchmark']);
b.vault.write('manuals/workflows/release-checklist.md', '# Release checklist\n\n## Before tagging\n- Run the full test suite\n- Update CHANGELOG.md\n\n## After tagging\n- Build signed artifacts\n- Verify checksums\n');
b.indexer.scan();
createHandoff(b, { project: 'atlas', agent: 'claude-code', objective: 'Fix unbounded thumbnail cache', completed: ['Reproduced with 200k-photo library'], unfinished: ['Implement LRU eviction'], next_actions: ['Write eviction tests', 'Benchmark memory after import'], memories: [bug.id, fix.id] });
b.inbox.propose({ kind: 'neuron', title: 'Atlas thumbnails are 256px JPEGs', reason: 'Observed in thumbnail.rs by an agent', neuron: { type: 'fact', title: 'Atlas thumbnails are 256px JPEGs', content: 'Thumbnails are generated as 256px JPEG at quality 80.', project: 'atlas', confidence: 0.7, source: 'src/thumbnail.rs' } }, { by: 'agent', agent: 'codex' });
void me; void p1; void d1; void d2; void lesson;
console.log(`Demo vault at ${dir}: ${JSON.stringify(b.graph.stats())}`);
b.close();
