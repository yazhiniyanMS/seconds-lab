import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { err } from '../core/errors.ts';

/** Read-only git access. Never runs a command that writes to the repository. */
const READONLY = new Set(['rev-parse', 'status', 'log', 'branch', 'ls-files', 'remote', 'show', 'diff']);

export function git(repo: string, args: string[]): string {
  if (!READONLY.has(args[0])) throw err('GIT_DENIED', `git ${args[0]} is not permitted (read-only integration)`);
  if (!existsSync(join(repo, '.git')) && !existsSync(repo)) throw err('NO_REPO', `Repository not found: ${repo}`);
  return execFileSync('git', ['-C', repo, '--no-pager', ...args], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 15_000,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export interface GitState { branch: string; head: string; dirty: string[]; ahead_behind?: string; recent: { sha: string; date: string; author: string; subject: string }[]; branches: string[] }

export function gitState(repo: string, commits = 15): GitState | { error: string } {
  try {
    git(repo, ['rev-parse', '--git-dir']);
  } catch (e) { return { error: `not a git repository: ${(e as Error).message.split('\n')[0]}` }; }
  const branch = safe(() => git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), '(unknown)');
  const head = safe(() => git(repo, ['rev-parse', '--short', 'HEAD']).trim(), '(no commits)');
  const dirty = safe(() => git(repo, ['status', '--porcelain=v1']).split('\n').filter(Boolean), [] as string[]);
  const recent = safe(() => git(repo, ['log', `-n${commits}`, '--date=short', '--pretty=format:%h%x1f%ad%x1f%an%x1f%s']).split('\n').filter(Boolean)
    .map((l) => { const [sha, date, author, subject] = l.split('\x1f'); return { sha, date, author, subject }; }), []);
  const branches = safe(() => git(repo, ['branch', '--format=%(refname:short)']).split('\n').filter(Boolean), [] as string[]);
  return { branch, head, dirty, recent, branches };
}

function safe<T>(fn: () => T, d: T): T { try { return fn(); } catch { return d; } }
