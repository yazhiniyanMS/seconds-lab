/**
 * Synthetic vault generator for benchmarks: writes real neuron Markdown files (no app shortcuts),
 * so the normal indexer and queries are exercised. Deterministic for a given size.
 */
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Vault } from '../src/vault/vault.ts';
import { serializeFrontmatter } from '../src/core/frontmatter.ts';

const TYPES = ['fact', 'decision', 'technical', 'concept', 'task', 'problem', 'solution', 'lesson', 'idea', 'goal', 'event', 'observation'];
const WORDS = 'cache index graph agent loop provider retry parser stream token budget vault sync conflict device key relay schema migration query latency memory embedding vector chunk manual session handoff project goal milestone review metric test build deploy release battery sensor motor gait robot camera garden soil compost tomato budget invoice tax travel flight hotel'.split(' ');

export function generateVault(dir: string, n: number, opts: { projects?: number; people?: number; linksPer?: number } = {}) {
  let s = 42; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const v = Vault.create(dir, `Bench ${n}`);
  const P = opts.projects ?? Math.max(3, Math.round(n / 500)), PE = opts.people ?? Math.max(5, Math.round(n / 100)), LP = opts.linksPer ?? 2.5;
  const projects = Array.from({ length: P }, (_, i) => `proj-${i}`);
  for (const p of projects) {
    mkdirSync(join(dir, 'projects', p), { recursive: true });
    writeFileSync(join(dir, 'projects', p, 'PROJECT.md'), serializeFrontmatter({ kind: 'project', name: p, slug: p, status: 'active' }, `# ${p}\n\nSynthetic project ${p}.\n`));
  }
  const ids: string[] = [];
  const id = (i: number) => `n_bench${String(i).padStart(15, '0')}`;
  const base = Date.parse('2024-01-01T00:00:00Z');
  for (let i = 0; i < n; i++) ids.push(id(i));
  for (let i = 0; i < n; i++) {
    const isPerson = i < PE;
    const type = isPerson ? 'person' : pick(TYPES);
    const project = isPerson || rnd() < 0.2 ? undefined : pick(projects);
    const title = isPerson ? `Person ${i} ${pick(WORDS)}` : `${pick(WORDS)} ${pick(WORDS)} ${type} ${i}`;
    const nl = Math.floor(rnd() * LP * 2);
    const links = [];
    for (let k = 0; k < nl; k++) {
      // Preferential attachment-ish: 30% of links go to the first 2% of nodes (hubs), rest random.
      const t = rnd() < 0.3 ? Math.floor(rnd() * Math.max(1, n * 0.02)) : Math.floor(rnd() * n);
      if (t !== i) links.push({ rel: pick(['related_to', 'depends_on', 'supports', 'part_of', 'derived_from', 'references']), to: ids[t], status: rnd() < 0.05 ? 'proposed' : 'confirmed' });
    }
    if (!isPerson && rnd() < 0.15) links.push({ rel: 'created_by', to: ids[Math.floor(rnd() * PE)], status: 'confirmed' });
    const created = new Date(base + Math.floor(rnd() * 700) * 864e5).toISOString();
    const fm = { id: ids[i], type, title, project, tags: [pick(WORDS)], topics: rnd() < 0.3 ? [pick(WORDS)] : undefined, status: rnd() < 0.03 ? 'superseded' : 'active',
      confidence: Math.round((0.5 + rnd() * 0.5) * 100) / 100, importance: 1 + Math.floor(rnd() * 5), privacy: 'normal', created, updated: created,
      provenance: [{ by: pick(['user', 'user', 'agent', 'rule']), at: created }], links };
    const folder = project ? `projects/${project}/memory/${type}` : `brain/neurons/${type}`;
    mkdirSync(join(dir, folder), { recursive: true });
    const body = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => pick(WORDS)).join(' ') + `. Detail about ${pick(WORDS)} and ${pick(WORDS)}.`;
    writeFileSync(join(dir, folder, `${ids[i]}.md`), serializeFrontmatter(fm, body));
  }
  return { vault: v, ids, projects };
}
