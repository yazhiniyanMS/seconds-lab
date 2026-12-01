import { existsSync, readdirSync, statSync, statfsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { appHome, indexDir } from '../vault/home.ts';
import { FORMAT_VERSION } from '../vault/vault.ts';
import { SCHEMA_VERSION } from '../index/db.ts';
import { recoverInterruptedWrites } from '../core/atomic.ts';
import type { Brain } from '../brain.ts';

/**
 * System integrity checks (docs/OPERATIONS.md): index, sync state, interrupted writes, secret permissions, disk space,
 * runtime, backups. Knowledge-quality checks live in health.ts. `fix` only does safe, reversible repairs.
 */
export interface DoctorCheck { check: string; status: 'ok' | 'warn' | 'error' | 'fixed'; message: string; fix?: string }

export function doctor(brain: Brain, opts: { fix?: boolean } = {}): { ok: boolean; checks: DoctorCheck[] } {
  const c: DoctorCheck[] = [];
  const add = (x: DoctorCheck) => c.push(x);

  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 24 ? { check: 'runtime', status: 'ok', message: `Node ${process.versions.node}` } : { check: 'runtime', status: 'error', message: `Node ${process.versions.node} is too old`, fix: 'Install Node.js 24 or newer' });

  const fv = brain.vault.meta.format_version;
  add(fv <= FORMAT_VERSION ? { check: 'vault-format', status: 'ok', message: `vault format ${fv}` } : { check: 'vault-format', status: 'error', message: `vault format ${fv} is newer than this BrainOS supports (${FORMAT_VERSION})`, fix: 'Upgrade BrainOS' });

  // Index: integrity, schema, coverage of the vault.
  if (brain.indexRecovered) add({ check: 'index', status: 'fixed', message: `index was corrupt and has been rebuilt (old file kept as index.db.corrupt-*): ${brain.indexRecovered}` });
  const qc = (brain.db.prepare('PRAGMA quick_check').get() as any).quick_check;
  const uv = (brain.db.prepare('PRAGMA user_version').get() as any).user_version;
  add(qc === 'ok' && uv === SCHEMA_VERSION ? { check: 'index', status: 'ok', message: `index schema v${uv}, integrity ok` } : { check: 'index', status: 'error', message: `index ${qc !== 'ok' ? `integrity: ${qc}` : `schema v${uv} ≠ v${SCHEMA_VERSION}`}`, fix: 'Restart BrainOS (it rebuilds a corrupt index), or delete the index folder' });
  // Same scope as the indexer: Markdown outside system/, archive/ and templates/; neurons and documents are separate tables.
  const files = brain.vault.listFiles('').filter((f) => !f.dir && /\.md$/i.test(f.path) && !/^(system|archive|templates)\//.test(f.path)).length;
  const indexed = (brain.db.prepare(`SELECT COUNT(*) c FROM (SELECT path FROM docs UNION SELECT path FROM neurons) WHERE path NOT LIKE 'archive/%' AND path NOT LIKE 'system/%' AND path NOT LIKE 'templates/%'`).get() as any).c as number;
  if (Math.abs(files - indexed) > Math.max(2, files * 0.02)) {
    if (opts.fix) { brain.indexer.scan({ force: true }); add({ check: 'index-coverage', status: 'fixed', message: `re-indexed (${indexed} of ${files} notes were indexed)` }); }
    else add({ check: 'index-coverage', status: 'warn', message: `${indexed} of ${files} notes indexed`, fix: 'brain doctor --fix (full re-index)' });
  } else add({ check: 'index-coverage', status: 'ok', message: `${indexed} of ${files} notes indexed` });

  // Sync state (separate file; never rebuilt automatically because it holds unsent changes).
  const sdb = join(indexDir(brain.vault.meta.vault_id), 'sync.db');
  if (existsSync(sdb)) {
    const r = (brain.syncDb.prepare('PRAGMA quick_check').get() as any).quick_check;
    const pending = (brain.syncDb.prepare(`SELECT COUNT(*) c FROM sync_ops WHERE direction = 'out' AND status = 'pending'`).get() as any).c;
    add(r === 'ok' ? { check: 'sync-state', status: 'ok', message: `sync state ok, ${pending} change(s) waiting to upload` } : { check: 'sync-state', status: 'error', message: `sync state integrity: ${r}`, fix: 'Back up the vault, then move sync.db aside and run brain sync now (all files are re-checked against the relay)' });
  }

  // Interrupted writes.
  if (opts.fix) { const r = recoverInterruptedWrites(brain.vault.root); add({ check: 'interrupted-writes', status: r.length ? 'fixed' : 'ok', message: r.length ? `removed ${r.length} temp file(s) from interrupted writes` : 'none' }); }
  else {
    let n = 0;
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules') walk(join(d, e.name)); } else if (e.name.startsWith('.brain-tmp-')) n++; } };
    walk(brain.vault.root);
    add(n ? { check: 'interrupted-writes', status: 'warn', message: `${n} temp file(s) left by interrupted writes (the real files are intact)`, fix: 'brain doctor --fix' } : { check: 'interrupted-writes', status: 'ok', message: 'none' });
  }

  // Secrets must be private.
  const sec = join(appHome(), 'secrets');
  if (existsSync(sec) && process.platform !== 'win32') {
    const loose: string[] = [];
    const visit = (p: string, want: number) => { const m = statSync(p).mode & 0o777; if (m & 0o077) { loose.push(`${p} (${m.toString(8)})`); if (opts.fix) chmodSync(p, want); } };
    visit(sec, 0o700);
    const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { visit(p, 0o700); walk(p); } else visit(p, 0o600); } };
    walk(sec);
    add(!loose.length ? { check: 'secret-permissions', status: 'ok', message: 'keys and tokens readable by you only' }
      : opts.fix ? { check: 'secret-permissions', status: 'fixed', message: `tightened ${loose.length} permission(s)` }
      : { check: 'secret-permissions', status: 'error', message: `readable by others: ${loose.slice(0, 3).join(', ')}`, fix: 'brain doctor --fix' });
  }

  // Disk space where the vault and the index live.
  for (const [what, p] of [['vault', brain.vault.root], ['index', appHome()]] as const) {
    try { const s = statfsSync(p); const free = s.bavail * s.bsize; add(free < 500 * 1048576 ? { check: `disk-${what}`, status: 'warn', message: `${(free / 1048576).toFixed(0)} MB free`, fix: 'Free disk space; writes fail safely but new notes cannot be saved' } : { check: `disk-${what}`, status: 'ok', message: `${(free / 1073741824).toFixed(1)} GB free` }); } catch { /* unsupported */ }
  }

  // Backups.
  const bdir = join(appHome(), 'backups');
  const last = existsSync(bdir) ? readdirSync(bdir).filter((f) => f.endsWith('.tar.gz')).map((f) => statSync(join(bdir, f)).mtimeMs).sort((a, b) => b - a)[0] : undefined;
  const days = last ? (Date.now() - last) / 864e5 : Infinity;
  add(days <= 14 ? { check: 'backup', status: 'ok', message: `last backup ${days < 1 ? 'today' : `${Math.floor(days)} day(s) ago`}` } : { check: 'backup', status: 'warn', message: last ? `last backup ${Math.floor(days)} days ago` : 'no backup yet', fix: 'brain backup' });

  return { ok: !c.some((x) => x.status === 'error'), checks: c };
}
