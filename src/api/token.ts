import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { secretFile } from '../vault/home.ts';

/** Per-device API token, stored outside the vault with 0600 permissions. */
export function apiToken(): string {
  const p = secretFile('api-token');
  if (existsSync(p)) return readFileSync(p, 'utf8').trim();
  const t = randomBytes(32).toString('base64url');
  writeFileSync(p, t, { mode: 0o600 });
  chmodSync(p, 0o600);
  return t;
}

export function tokenOk(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
