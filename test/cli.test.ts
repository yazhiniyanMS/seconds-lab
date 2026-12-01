import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { TMP } from './helpers.ts';

const BIN = fileURLToPath(new URL('../bin/brain.js', import.meta.url));
const env = { ...process.env, BRAINOS_HOME: join(TMP, 'cli-home') };
const vault = join(TMP, 'cli-vault');
const brain = (...args: string[]) => execFileSync(process.execPath, [BIN, ...args, '--vault', vault], { env, encoding: 'utf8' });

test('CLI: init, add, search, context, project, handoff, health, sync, backup', () => {
  execFileSync(process.execPath, [BIN, 'init', vault], { env, encoding: 'utf8' });
  brain('project', 'create', 'cli-proj', '--name', 'CLI Project');
  const saved = brain('memory', 'add', '--type', 'decision', '--title', 'Use Rust for the indexer daemon', '--content', 'Rust gives predictable memory use.', '--project', 'cli-proj', '--json');
  const id = JSON.parse(saved).id;
  const s = JSON.parse(brain('search', 'rust indexer', '--json'));
  assert.equal(s.hits[0].ref, id);
  const c = JSON.parse(brain('context', 'cli-proj', '--task', 'indexer language', '--preset', 'minimal', '--json'));
  assert.ok(c.used <= c.budget && c.items.some((i: any) => i.ref === id));
  brain('project', 'task', 'cli-proj', '--add', 'Benchmark the indexer');
  assert.match(brain('project', 'status', 'cli-proj'), /Benchmark the indexer/);
  assert.match(brain('handoff', 'cli-proj', '--objective', 'Prototype', '--unfinished', 'benchmarks'), /Handoff written/);
  assert.match(brain('resume', 'cli-proj'), /benchmarks/);
  JSON.parse(brain('health', '--json'));
  assert.equal(JSON.parse(brain('sync', 'status', '--json')).conflicts, 0);
  assert.match(brain('backup', '--out', join(TMP, 'cli-backups')), /Backup .*\.tar\.gz/);
  assert.match(brain('index', 'rebuild'), /Rebuilt index/);
  assert.match(brain('mcp', 'config'), /claude mcp add brainos/);
});

test('CLI: errors are reported with codes and non-zero exit', () => {
  const r = spawnSync(process.execPath, [BIN, 'memory', 'get', 'n_missing00000000000000', '--vault', vault], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /NOT_FOUND/);
  const u = spawnSync(process.execPath, [BIN, 'bogus', '--vault', vault], { env, encoding: 'utf8' });
  assert.equal(u.status, 2);
});
