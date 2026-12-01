import { SyncEngine, type SyncReport } from './engine.ts';
import { vaultKey } from './devices.ts';
import type { Brain } from '../brain.ts';

/**
 * Background sync while the app runs: a round every `intervalMs`, soon after local changes, and on demand.
 * Failures back off exponentially (30 s → 10 min). State: up_to_date | syncing | pending | offline | failed | conflict.
 */
export class SyncService {
  brain: Brain; engine: SyncEngine;
  state: 'disabled' | 'idle' | 'syncing' | 'offline' | 'failed' = 'idle';
  lastError: string | null = null; lastReport: SyncReport | null = null; nextAt = 0;
  private timer?: NodeJS.Timeout; private failures = 0; private running: Promise<SyncReport | null> | null = null;
  intervalMs: number;
  constructor(brain: Brain, intervalMs = 60_000) { this.brain = brain; this.engine = new SyncEngine(brain); this.intervalMs = intervalMs; }

  configured() { return !!vaultKey(this.brain.vault.meta.vault_id) && !!this.engine.meta('relay'); }

  start() { this.schedule(2_000); return this; }
  stop() { clearTimeout(this.timer); }
  /** Local change seen: sync soon (debounced by the scheduler). */
  poke() { if (this.state !== 'syncing' && this.failures === 0) this.schedule(5_000); }

  private schedule(ms: number) { clearTimeout(this.timer); this.nextAt = Date.now() + ms; this.timer = setTimeout(() => { void this.syncNow(); }, ms); this.timer.unref?.(); }

  async syncNow(): Promise<SyncReport | null> {
    if (!this.configured()) { this.state = 'disabled'; return null; }
    if (this.running) return this.running;
    this.state = 'syncing';
    this.running = (async () => {
      try {
        const r = await this.engine.syncNow();
        this.lastReport = r; this.lastError = r.errors.length ? r.errors.slice(0, 3).join('; ') : null;
        this.failures = 0; this.state = 'idle'; this.engine.setMeta('last_error', this.lastError ?? '');
        this.schedule(this.intervalMs);
        return r;
      } catch (e) {
        this.failures++;
        this.lastError = (e as Error).message; this.engine.setMeta('last_error', this.lastError);
        this.state = /unreachable|fetch failed|ECONN|timeout/i.test(this.lastError) ? 'offline' : 'failed';
        this.schedule(Math.min(600_000, 30_000 * 2 ** (this.failures - 1)));
        return null;
      } finally { this.running = null; }
    })();
    return this.running;
  }

  status() {
    const s = this.engine.status();
    const conflicts = this.lastReport?.conflicts.length ?? 0;
    const summary = !s.configured ? 'not set up' : this.state === 'syncing' ? 'syncing' : this.state === 'offline' ? 'offline' : this.state === 'failed' ? 'failed'
      : conflicts ? 'conflict detected' : s.pending ? 'pending' : 'up to date';
    return { ...s, state: this.state, summary, last_error: this.lastError || s.last_error || null, next_sync: this.nextAt ? new Date(this.nextAt).toISOString() : null, failures: this.failures };
  }
}
