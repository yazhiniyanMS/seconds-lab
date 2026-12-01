import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync, mkdirSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256, nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import type { Vault } from '../vault/vault.ts';
import { Vault as VaultClass } from '../vault/vault.ts';
import type { Brain } from '../brain.ts';

const MANIFEST = 'BRAIN-BACKUP-MANIFEST.json';

/** Full vault backup as .tar.gz with a per-file SHA-256 manifest. Indexes are not included (they are rebuilt). */
export function backup(vault: Vault, outDir: string): { file: string; files: number; bytes: number } {
  mkdirSync(outDir, { recursive: true });
  const files: Record<string, string> = {};
  let bytes = 0;
  const walk = (rel: string) => {
    for (const e of readdirSync(join(vault.root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.startsWith('.brain-tmp-') || e.name === '.git' || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) { const buf = readFileSync(join(vault.root, r)); files[r] = sha256(buf); bytes += buf.length; }
    }
  };
  walk('');
  const stage = mkdtempSync(join(tmpdir(), 'brain-backup-'));
  try {
    writeFileSync(join(stage, MANIFEST), JSON.stringify({ vault_id: vault.meta.vault_id, name: vault.meta.name, created: nowIso(), files }, null, 1));
    const file = resolve(outDir, `${vault.meta.name.replace(/[^\w-]+/g, '_')}-${nowIso().replace(/[:.]/g, '-')}.tar.gz`);
    execFileSync('tar', ['-czf', file, '-C', stage, MANIFEST, '-C', vault.root, ...Object.keys(files)], { maxBuffer: 64 * 1024 * 1024 });
    return { file, files: Object.keys(files).length, bytes };
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

/** Restore into a NEW directory and verify every file against the manifest. Never overwrites an existing vault. */
export function restore(archive: string, target: string): { root: string; files: number; verified: boolean } {
  const root = resolve(target);
  if (existsSync(root) && readdirSync(root).length) throw err('DIR_NOT_EMPTY', `Restore target must be empty: ${root}`);
  const list = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);
  for (const p of list) if (p.startsWith('/') || p.split('/').includes('..')) throw err('PATH_TRAVERSAL', `Unsafe path in archive: ${p}`);
  const stage = `${root}.restoring-${Date.now()}`;
  mkdirSync(stage, { recursive: true });
  try {
    execFileSync('tar', ['-xzf', archive, '-C', stage]);
    const manifest = JSON.parse(readFileSync(join(stage, MANIFEST), 'utf8'));
    const bad: string[] = [];
    for (const [rel, hash] of Object.entries<string>(manifest.files)) {
      const p = join(stage, rel);
      if (!existsSync(p) || sha256(readFileSync(p)) !== hash) bad.push(rel);
    }
    if (bad.length) throw err('BACKUP_CORRUPT', `${bad.length} file(s) failed verification`, bad.slice(0, 20));
    rmSync(join(stage, MANIFEST));
    if (existsSync(root)) rmSync(root, { recursive: true });
    renameSync(stage, root);
    VaultClass.open(root);
    return { root, files: Object.keys(manifest.files).length, verified: true };
  } catch (e) {
    rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}

/** Interoperable export: every neuron as one JSON line (plus the Markdown vault itself is already portable). */
export function exportJsonl(brain: Brain, out: string): { neurons: number } {
  const ids = brain.db.prepare('SELECT id FROM neurons ORDER BY created').all() as { id: string }[];
  const lines = ids.map(({ id }) => JSON.stringify(brain.neurons.get(id)));
  writeFileSync(out, lines.join('\n') + (lines.length ? '\n' : ''));
  return { neurons: lines.length };
}
