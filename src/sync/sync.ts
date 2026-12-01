import { readdirSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { newId, nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import type { Brain } from '../brain.ts';

export interface SyncConflict { kind: 'file' | 'duplicate-id'; tool?: string; conflict: string; original?: string; id?: string; paths?: string[] }

const PATTERNS: { tool: string; re: RegExp }[] = [
  { tool: 'syncthing', re: /^(.*)\.sync-conflict-\d{8}-\d{6}(?:-[A-Z0-9]+)?(\.[^.]+)$/ },
  { tool: 'dropbox', re: /^(.*) \([^)]*conflicted copy[^)]*\)(\.[^.]+)$/i },
  { tool: 'nextcloud', re: /^(.*) \(conflicted copy [^)]*\)(\.[^.]+)$/i },
  { tool: 'icloud', re: /^(.*) (\d)(\.[^.]+)$/ },
  { tool: 'generic', re: /^(.*)[._-]conflict[^.]*(\.[^.]+)$/i },
];

export function detectConflictName(name: string): { tool: string; original: string } | null {
  for (const p of PATTERNS) {
    const m = p.re.exec(name);
    if (!m) continue;
    const original = p.tool === 'icloud' ? `${m[1]}${m[3]}` : `${m[1]}${m[2]}`;
    return { tool: p.tool, original };
  }
  return null;
}

/** Scan the vault for sync-tool conflict copies and duplicated neuron ids. Read-only. */
export function findConflicts(brain: Brain): SyncConflict[] {
  const out: SyncConflict[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const abs = join(d, e.name);
      if (e.isDirectory()) { if (!['archive', 'node_modules'].includes(e.name)) walk(abs); continue; }
      const c = detectConflictName(e.name);
      if (!c) continue;
      const orig = join(d, c.original);
      if (c.tool === 'icloud' && !existsSync(orig)) continue; // "file 2.md" alone is just a filename
      out.push({ kind: 'file', tool: c.tool, conflict: brain.vault.rel(abs), original: existsSync(orig) ? brain.vault.rel(orig) : undefined });
    }
  };
  walk(brain.vault.root);
  const dupes = brain.db.prepare('SELECT id, group_concat(path, char(10)) AS paths FROM id_dupes GROUP BY id').all() as any[];
  for (const d of dupes) {
    const paths = String(d.paths).split('\n').filter((p) => existsSync(brain.vault.path(p)));
    if (paths.length > 1 && !out.some((o) => paths.includes(o.conflict))) out.push({ kind: 'duplicate-id', conflict: paths[1], id: d.id, paths });
  }
  return out;
}

/** Line diff (LCS) for the conflict UI. */
export function lineDiff(a: string, b: string): { op: ' ' | '-' | '+'; line: string }[] {
  const A = a.split('\n'), B = b.split('\n');
  if (A.length * B.length > 4_000_000) return [...A.map((line) => ({ op: '-' as const, line })), ...B.map((line) => ({ op: '+' as const, line }))];
  const dp = Array.from({ length: A.length + 1 }, () => new Uint32Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { op: ' ' | '-' | '+'; line: string }[] = [];
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out.push({ op: ' ', line: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', line: A[i++] });
    else out.push({ op: '+', line: B[j++] });
  }
  while (i < A.length) out.push({ op: '-', line: A[i++] });
  while (j < B.length) out.push({ op: '+', line: B[j++] });
  return out;
}

export type Resolution = 'keep-original' | 'keep-conflict' | 'keep-both';

/** Resolve a conflict. The losing version is moved to archive/conflicts — never deleted. */
export function resolveConflict(brain: Brain, conflictRel: string, how: Resolution, originalRel?: string): { kept: string[]; archived: string[] } {
  const c = detectConflictName(basename(conflictRel));
  const original = originalRel ?? (c ? join(dirname(conflictRel), c.original) : undefined);
  if (!brain.vault.exists(conflictRel)) throw err('NOT_FOUND', `No such file ${conflictRel}`);
  const stamp = nowIso().replace(/[:.]/g, '-');
  const archive = (rel: string) => { const t = `archive/conflicts/${stamp}/${rel}`; brain.vault.move(rel, t); brain.indexer.removePath(rel); return t; };
  let result: { kept: string[]; archived: string[] };
  if (how === 'keep-original') {
    result = { kept: original ? [original] : [], archived: [archive(conflictRel)] };
  } else if (how === 'keep-conflict') {
    if (!original) throw err('VALIDATION', 'original path unknown; pass it explicitly');
    const archived = brain.vault.exists(original) ? [archive(original)] : [];
    brain.vault.move(conflictRel, original);
    brain.indexer.removePath(conflictRel);
    result = { kept: [original], archived };
  } else {
    // keep both: give the conflict copy a fresh identity so both neurons coexist, linked to each other.
    const text = readFileSync(brain.vault.path(conflictRel), 'utf8');
    const parsed = parseFrontmatter<any>(text);
    const target = original ? join(dirname(original), `${basename(original, '.md')}-${stamp.slice(0, 10)}-copy.md`) : conflictRel.replace(/\.md$/, '-copy.md');
    if (parsed.data.id && parsed.data.type) {
      const oldId = parsed.data.id;
      parsed.data.id = newId('n');
      parsed.data.links = [...(parsed.data.links ?? []), { rel: 'related_to', to: oldId, status: 'confirmed', note: 'kept from sync conflict' }];
      parsed.data.updated = nowIso();
    }
    brain.vault.write(target, serializeFrontmatter(parsed.data, parsed.body));
    const archived = [archive(conflictRel)];
    result = { kept: [original, target].filter(Boolean) as string[], archived };
  }
  brain.indexer.scan();
  brain.audit.log({ actor: 'user', action: 'sync.resolve', target: conflictRel, outcome: 'ok', detail: how });
  return result;
}

/** Sync health: what syncs, how, and whether anything needs attention. */
export function syncStatus(brain: Brain) {
  const root = brain.vault.root;
  const tool = existsSync(join(root, '.stfolder')) ? 'syncthing' : root.includes('Mobile Documents') ? 'icloud-drive' : existsSync(join(root, '.git')) ? 'git' : root.toLowerCase().includes('dropbox') ? 'dropbox' : 'none-detected';
  const conflicts = findConflicts(brain);
  const lastScan = (brain.db.prepare(`SELECT value FROM meta WHERE key = 'last_scan'`).get() as any)?.value;
  const devices = existsSync(join(root, 'system/audit')) ? [...new Set(readdirSync(join(root, 'system/audit')).map((f) => f.replace(/-\d{4}-\d{2}\.jsonl$/, '')))] : [];
  return { device: brain.device.device_id, device_name: brain.device.device_name, vault: root, sync_tool: tool, devices_seen: devices, last_scan: lastScan,
    conflicts: conflicts.length, conflict_list: conflicts, index_location: 'device-local (not synced)', healthy: conflicts.length === 0,
    vault_modified: statSync(join(root, 'system/vault.yaml')).mtime.toISOString() };
}
