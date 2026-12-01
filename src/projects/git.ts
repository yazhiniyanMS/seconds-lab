import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { err } from '../core/errors.ts';

/** Read-only git access. Never runs a command that writes to the repository. */
const READONLY = new Set(['rev-parse', 'status', 'log', 'branch', 'ls-files', 'remote', 'show', 'diff', 'rev-list', 'tag', 'describe']);

/**
 * Some read subcommands have writing forms (`git branch x`, `git tag x`, `git remote add`, `--output=file`).
 * Arguments are validated per subcommand so only read forms can run.
 */
function assertReadOnly(args: string[]) {
  const [cmd, ...rest] = args;
  if (!READONLY.has(cmd)) throw err('GIT_DENIED', `git ${cmd} is not permitted (read-only integration)`);
  for (const a of rest) {
    if (/^--output(=|$)|^--ext-diff$|^--textconv$|^-c$|^--exec/.test(a)) throw err('GIT_DENIED', `git option ${a} is not permitted`);
  }
  const positional = rest.filter((a) => !a.startsWith('-'));
  if (cmd === 'branch' && (positional.length || rest.some((a) => /^-(d|D|m|M|c|C|f|u)$|^--(delete|move|copy|force|set-upstream|unset-upstream|edit-description|track)/.test(a))))
    throw err('GIT_DENIED', 'git branch is permitted only for listing');
  if (cmd === 'tag' && !rest.some((a) => a === '-l' || a === '--list')) throw err('GIT_DENIED', 'git tag is permitted only with --list');
  if (cmd === 'remote' && !(rest.length === 0 || rest[0] === '-v' || rest[0] === 'get-url' || rest[0] === 'show')) throw err('GIT_DENIED', 'git remote is permitted only for listing');
}

export function git(repo: string, args: string[]): string {
  assertReadOnly(args);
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
