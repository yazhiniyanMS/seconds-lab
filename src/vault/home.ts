import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, existsSync, readFileSync, chmodSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { atomicWrite } from '../core/atomic.ts';
import { newId } from '../core/ids.ts';

/**
 * Device-local application home. Holds derived, non-synced state:
 * per-vault SQLite index, embedding cache, API token, device identity.
 * Override with BRAINOS_HOME (used by tests and portable installs).
 */
export function appHome(): string {
  const h = process.env.BRAINOS_HOME || join(homedir(), '.brainos');
  mkdirSync(h, { recursive: true, mode: 0o700 });
  return h;
}

export interface DeviceConfig { device_id: string; device_name: string; default_vault?: string; embedding?: EmbeddingConfig; extractor?: import('../memory/llm-extract.ts').ExtractorConfig; mcp?: { http_enabled?: boolean } }
export interface EmbeddingConfig { provider: 'none' | 'ollama'; model?: string; endpoint?: string }

export function deviceConfig(): DeviceConfig {
  const p = join(appHome(), 'device.yaml');
  if (existsSync(p)) return parse(readFileSync(p, 'utf8')) as DeviceConfig;
  const cfg: DeviceConfig = { device_id: newId('dev'), device_name: hostname(), embedding: { provider: 'none' } };
  atomicWrite(p, stringify(cfg));
  return cfg;
}

export function saveDeviceConfig(cfg: DeviceConfig): void {
  atomicWrite(join(appHome(), 'device.yaml'), stringify(cfg));
}

export function indexDir(vaultId: string): string {
  const d = join(appHome(), 'indexes', vaultId);
  mkdirSync(d, { recursive: true });
  return d;
}

export function secretFile(name: string): string {
  const d = join(appHome(), 'secrets');
  mkdirSync(d, { recursive: true, mode: 0o700 });
  try { chmodSync(d, 0o700); } catch { /* best effort */ }
  return join(d, name);
}
