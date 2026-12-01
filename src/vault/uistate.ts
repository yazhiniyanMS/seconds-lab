import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from '../core/atomic.ts';
import { appHome } from './home.ts';
import { err } from '../core/errors.ts';

/** Small device-local UI state (search history, saved searches). Never in the vault, never synced. */
const MAX = 64 * 1024;
const file = (vaultId: string) => { const d = join(appHome(), 'ui-state'); mkdirSync(d, { recursive: true }); return join(d, `${vaultId.replace(/[^\w-]/g, '')}.json`); };

export function loadUiState(vaultId: string): Record<string, unknown> {
  try { return existsSync(file(vaultId)) ? JSON.parse(readFileSync(file(vaultId), 'utf8')) : {}; } catch { return {}; }
}
export function saveUiState(vaultId: string, patch: unknown): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw err('VALIDATION', 'ui state must be an object');
  const next = { ...loadUiState(vaultId), ...(patch as object) };
  const text = JSON.stringify(next);
  if (text.length > MAX) throw err('VALIDATION', 'ui state too large');
  atomicWrite(file(vaultId), text);
  return next;
}
