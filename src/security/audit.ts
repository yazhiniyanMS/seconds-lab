import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nowIso } from '../core/ids.ts';

export interface AuditEntry { at: string; device: string; actor: string; action: string; target?: string; outcome: 'ok' | 'denied' | 'error' | 'proposed'; detail?: string }

/**
 * Append-only per-device JSONL audit log inside the vault (system/audit/<device>-<yyyy-mm>.jsonl).
 * Per-device files never conflict under folder sync. Query text is NOT logged, only tool names and targets.
 */
export class AuditLog {
  dir: string;
  device: string;
  constructor(vaultRoot: string, device: string) {
    this.dir = join(vaultRoot, 'system/audit');
    this.device = device;
    mkdirSync(this.dir, { recursive: true });
  }
  log(e: Omit<AuditEntry, 'at' | 'device'>) {
    const entry: AuditEntry = { at: nowIso(), device: this.device, ...e };
    const file = join(this.dir, `${this.device}-${entry.at.slice(0, 7)}.jsonl`);
    appendFileSync(file, JSON.stringify(entry) + '\n');
  }
  recent(limit = 100): AuditEntry[] {
    const files = readdirSync(this.dir).filter((f) => f.endsWith('.jsonl')).sort().slice(-6);
    const rows: AuditEntry[] = [];
    for (const f of files) for (const line of readFileSync(join(this.dir, f), 'utf8').split('\n')) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch { /* skip torn line */ }
    }
    return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
}
