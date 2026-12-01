import { resolve, relative, sep, isAbsolute } from 'node:path';
import { realpathSync, existsSync } from 'node:fs';
import { err } from './errors.ts';

/**
 * Resolve a vault-relative path and guarantee it stays inside the vault.
 * Rejects absolute paths, `..` escapes, NUL bytes and symlinks that point outside.
 */
export function safeJoin(root: string, rel: string): string {
  if (typeof rel !== 'string' || rel.length === 0) throw err('INVALID_PATH', 'Path is required');
  if (rel.includes('\0')) throw err('INVALID_PATH', 'Path contains NUL byte');
  if (isAbsolute(rel)) throw err('PATH_TRAVERSAL', 'Absolute paths are not allowed');
  const abs = resolve(root, rel);
  const r = relative(root, abs);
  if (r === '' || r.startsWith('..') || isAbsolute(r)) throw err('PATH_TRAVERSAL', `Path escapes vault: ${rel}`);
  // Follow symlinks for the deepest existing ancestor.
  let probe = abs;
  while (!existsSync(probe)) {
    const parent = resolve(probe, '..');
    if (parent === probe) break;
    probe = parent;
  }
  const realRoot = realpathSync(root);
  const realProbe = realpathSync(probe);
  if (realProbe !== realRoot && !realProbe.startsWith(realRoot + sep)) throw err('PATH_TRAVERSAL', `Path resolves outside vault: ${rel}`);
  return abs;
}

/** Vault-relative POSIX path. */
export const toRel = (root: string, abs: string) => relative(root, abs).split(sep).join('/');
