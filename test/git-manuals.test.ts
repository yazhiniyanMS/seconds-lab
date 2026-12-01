import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TMP, freshBrain } from './helpers.ts';
import { git, gitState } from '../src/projects/git.ts';
import { generateRepoManual, manualFreshness } from '../src/projects/manuals.ts';

const repo = join(TMP, 'repo');
mkdirSync(join(repo, 'src'), { recursive: true });
writeFileSync(join(repo, 'README.md'), '# Widget\n\nWidget renders charts from CSV files.\n');
writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'widget', version: '1.2.0', scripts: { build: 'tsc', test: 'vitest' }, dependencies: { d3: '^7' } }));
writeFileSync(join(repo, 'src', 'index.ts'), 'export const x = 1;\n');
const g = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
g('init', '-q'); g('add', '.'); g('commit', '-qm', 'initial widget');

test('git integration is read-only by construction', () => {
  for (const cmd of ['commit', 'push', 'checkout', 'reset', 'add', 'stash']) assert.throws(() => git(repo, [cmd]), /not permitted/);
  // Read subcommands with writing forms are blocked too.
  for (const a of [['branch', 'evil'], ['branch', '-D', 'main'], ['tag', 'v9'], ['remote', 'add', 'x', 'y'], ['diff', '--output=/tmp/x'], ['log', '--output=pwned']])
    assert.throws(() => git(repo, a), /permitted/, a.join(' '));
  assert.doesNotThrow(() => git(repo, ['branch', '--format=%(refname:short)']));
  assert.doesNotThrow(() => git(repo, ['tag', '--list']));
  const s = gitState(repo);
  assert.ok(!('error' in s));
  if (!('error' in s)) { assert.equal(s.recent[0].subject, 'initial widget'); assert.equal(s.dirty.length, 0); }
});

test('generated manual is grounded in cited files and detects staleness; user edits are never overwritten', () => {
  const b = freshBrain('man');
  b.projects.create({ slug: 'widget', name: 'Widget', repo_path: repo });
  const r = generateRepoManual(b, 'widget');
  assert.equal(r.action, 'created');
  const text = b.vault.read(r.path);
  assert.match(text, /Widget renders charts from CSV files/);
  assert.match(text, /`npm run build` → `tsc`/);
  assert.match(text, /`d3`/);
  assert.match(text, /initial widget/);
  assert.match(text, /path: README\.md\n\s+sha256: [0-9a-f]{64}/);
  assert.deepEqual(manualFreshness(b).map((f) => f.status), ['fresh']);
  assert.equal(generateRepoManual(b, 'widget').action, 'unchanged');
  // Source changes -> stale
  writeFileSync(join(repo, 'README.md'), '# Widget\n\nWidget renders charts from CSV and JSON files.\n');
  const f = manualFreshness(b)[0];
  assert.equal(f.status, 'stale');
  assert.deepEqual(f.changed, ['README.md']);
  // User edits the manual, then regeneration must propose, not overwrite.
  b.vault.write(r.path, b.vault.read(r.path).replace('## Tests', '## Tests\n\nMy own note about flaky tests.\n'));
  b.indexer.scan();
  const r2 = generateRepoManual(b, 'widget');
  assert.equal(r2.action, 'proposed');
  assert.match(b.vault.read(r.path), /My own note about flaky tests/);
  assert.equal(b.inbox.list()[0].kind, 'manual_update');
  // Repository untouched by all of the above.
  assert.equal(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), 'M README.md');
  assert.match(readFileSync(join(repo, 'README.md'), 'utf8'), /JSON/);
  b.close();
});
