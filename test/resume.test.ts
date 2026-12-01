import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TMP, freshBrain } from './helpers.ts';
import { resolveProject, resume, handoffSections, interruptedSessions } from '../src/projects/resume.ts';
import { parseFrontmatter, serializeFrontmatter } from '../src/core/frontmatter.ts';

const repo = join(TMP, 'resume-repo');
mkdirSync(join(repo, 'src'), { recursive: true });
writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
const g = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).toString();
g('init', '-q'); g('add', '.'); g('commit', '-qm', 'initial');

const b = freshBrain('resume');
b.projects.create({ slug: 'nexus-runtime', name: 'Nexus Runtime', repo_path: repo });
b.projects.create({ slug: 'garden', name: 'Garden Planner' });
b.projects.create({ slug: 'garden-2', name: 'Garden Tracker' });

test('project resolution: exact, phrase, hyphenated slug, misspelling; ambiguity is reported, never guessed', () => {
  assert.equal(resolveProject(b, 'nexus-runtime').slug, 'nexus-runtime');
  assert.equal(resolveProject(b, 'Nexus Runtime').slug, 'nexus-runtime');
  assert.equal(resolveProject(b, 'continue development on nexus runtime').slug, 'nexus-runtime');
  assert.equal(resolveProject(b, 'resume nexsu runtime').slug, 'nexus-runtime');
  assert.equal(resolveProject(b, 'garden').slug, 'garden', 'exact slug wins');
  assert.throws(() => resolveProject(b, 'compare garden planner with garden tracker'), /several projects/);
  assert.throws(() => resolveProject(b, 'quantum'), /No project matches/);
});

test('handoff sections are parsed; empty sections are empty', () => {
  const s = handoffSections('# H\n\n## Next recommended actions\n- one\n- two\n\n## Blockers\n_none recorded_\n- _none recorded_\n');
  assert.deepEqual(s['next recommended actions'], ['one', 'two']);
  assert.deepEqual(s['blockers'], []);
});

test('no handoff: findings say so and the recommendation is to define an objective', async () => {
  const r = await resume(b, 'garden', { context: false });
  assert.ok(r.findings.some((f) => f.kind === 'no_handoff'));
  assert.match(r.next.action, /Define the next objective/);
});

test('resume after a session: next actions and blockers come from the handoff with evidence; commits since are detected', async () => {
  const s = b.sessions.start('nexus-runtime', { objective: 'Add retry metrics', agent: 'claude-code' });
  b.sessions.update(s.id, { entries: [{ type: 'blocker', text: 'Need Grafana access' }, { type: 'next', text: 'Write the metrics exporter' }, { type: 'next', text: 'Add dashboard JSON' }] }, 'claude-code');
  const h = b.sessions.handoff(s.id, { summary: 'Exporter design agreed' }, 'claude-code');
  assert.match(b.vault.read(h.handoff), /## Summary\nExporter design agreed/);
  b.projects.updateTask('nexus-runtime', { add: 'Write the metrics exporter' });
  b.projects.updateTask('nexus-runtime', { add: 'Update README' });
  writeFileSync(join(repo, 'src', 'b.ts'), 'export const b = 2;\n'); g('add', '.'); g('commit', '-qm', 'add b by another agent');
  writeFileSync(join(repo, 'src', 'dirty.ts'), 'x\n');
  const r = await resume(b, 'resume nexus runtime', { context: true });
  assert.equal(r.latest_handoff!.path, h.handoff);
  assert.equal(r.changes_since_handoff.commits.length, 1);
  assert.deepEqual(r.changes_since_handoff.files, ['src/b.ts']);
  const kinds = r.findings.map((f) => f.kind);
  for (const k of ['commits_since_handoff', 'uncommitted_changes']) assert.ok(kinds.includes(k), k);
  const actions = r.recommendations.map((x) => x.action);
  assert.match(actions[0], /Review the 1 commit/);
  assert.ok(actions.includes('Resolve blocker: Need Grafana access'));
  assert.ok(actions.includes('Write the metrics exporter'));
  assert.equal(actions.filter((a) => /metrics exporter/.test(a)).length, 1, 'duplicate task merged into the handoff action');
  assert.ok(actions.includes('Update README'));
  assert.ok(r.recommendations.every((x) => x.evidence.length > 0), 'every recommendation cites evidence');
  assert.ok(r.context && r.context.used <= r.context.budget);
  assert.equal(r.context!.task, 'Add retry metrics', 'defaults to the handoff objective');
});

test('interrupted sessions are detected and recovered from recorded entries only', async () => {
  const s = b.sessions.start('nexus-runtime', { objective: 'Refactor adapters', agent: 'codex' });
  b.sessions.update(s.id, { entries: [{ type: 'progress', text: 'Moved adapter interface' }] }, 'codex');
  // Age the session: last update 10 hours ago.
  const old = new Date(Date.now() - 10 * 3600_000).toISOString();
  const p = b.sessions.get(s.id).path;
  const parsed = parseFrontmatter<any>(b.vault.read(p));
  b.vault.write(p, serializeFrontmatter({ ...parsed.data, updated: old }, parsed.body)); b.indexer.scan();
  assert.deepEqual(interruptedSessions(b, 6).map((x) => x.id), [s.id]);
  const r = await resume(b, 'nexus-runtime', { context: false });
  assert.ok(r.findings.some((f) => f.kind === 'interrupted_session'));
  assert.match(r.next.action, new RegExp(`Recover interrupted session ${s.id}`));
  const rec = b.sessions.recover(s.id, 'claude-code');
  assert.equal(rec.session.status, 'interrupted');
  const text = b.vault.read(rec.handoff);
  assert.match(text, /Interrupted session — recovered handoff/);
  assert.match(text, /Moved adapter interface/);
  assert.match(text, /interrupted: true/);
  assert.throws(() => b.sessions.update(s.id, { entries: [{ type: 'note', text: 'x' }] }, 'codex'), /interrupted/);
  assert.equal(interruptedSessions(b, 6).length, 0);
});
