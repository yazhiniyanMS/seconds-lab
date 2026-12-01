import { existsSync, readFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from '../core/atomic.ts';
import { appHome } from '../vault/home.ts';
import { err } from '../core/errors.ts';

/**
 * Graph UI preferences: device-local (~/.brainos/graph-state/<vault_id>.json), never in the vault.
 * Layout positions are view state, not knowledge, so they never enter neuron files.
 */
export interface GraphState {
  version: 1;
  view?: { scope: 'global' | 'project' | 'person' | 'topic'; value?: string };
  layout?: 'force' | 'radial' | 'hierarchical' | 'clustered';
  depth?: number;
  nodeLimit?: number;
  filters?: Record<string, unknown>;
  hiddenRels?: string[];
  zoom?: { x: number; y: number; k: number };
  focus?: string | null;
  presets?: Record<string, { filters?: Record<string, unknown>; view?: GraphState['view']; layout?: GraphState['layout']; depth?: number; hiddenRels?: string[] }>;
  pinned?: Record<string, [number, number]>;
}

const MAX_BYTES = 256 * 1024;
const file = (vaultId: string) => { const d = join(appHome(), 'graph-state'); mkdirSync(d, { recursive: true }); return join(d, `${vaultId.replace(/[^\w-]/g, '')}.json`); };

export function loadGraphState(vaultId: string): GraphState {
  const p = file(vaultId);
  if (!existsSync(p)) return { version: 1 };
  try { const s = JSON.parse(readFileSync(p, 'utf8')); return s?.version === 1 ? s : { version: 1 }; } catch { return { version: 1 }; } // corrupt file -> defaults
}

export function saveGraphState(vaultId: string, s: unknown): GraphState {
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw err('VALIDATION', 'state must be an object');
  const text = JSON.stringify({ ...(s as object), version: 1 });
  if (text.length > MAX_BYTES) throw err('VALIDATION', `graph state too large (${text.length} bytes > ${MAX_BYTES})`);
  const st = JSON.parse(text) as GraphState;
  if (st.layout && !['force', 'radial', 'hierarchical', 'clustered'].includes(st.layout)) throw err('VALIDATION', 'unknown layout');
  if (st.pinned && Object.keys(st.pinned).length > 5000) throw err('VALIDATION', 'too many pinned positions');
  for (const v of Object.values(st.pinned ?? {})) if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite)) throw err('VALIDATION', 'pinned positions must be [x, y]');
  atomicWrite(file(vaultId), text);
  return st;
}

export function resetGraphState(vaultId: string, keepPresets = true): GraphState {
  const cur = loadGraphState(vaultId);
  const p = file(vaultId);
  if (!keepPresets || !cur.presets) { if (existsSync(p)) unlinkSync(p); return { version: 1 }; }
  return saveGraphState(vaultId, { version: 1, presets: cur.presets });
}
