import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { parse, stringify } from 'yaml';
import { atomicWrite, recoverInterruptedWrites } from '../core/atomic.ts';
import { safeJoin, toRel } from '../core/paths.ts';
import { err } from '../core/errors.ts';
import { newId, nowIso } from '../core/ids.ts';
import { VAULT_DIRS } from './layout.ts';
import { DEFAULT_PERMISSIONS } from '../security/permissions.ts';
import { DEFAULT_SETTINGS, type VaultSettings } from './settings.ts';

export interface VaultMeta { vault_id: string; name: string; format_version: number; created: string }

export const FORMAT_VERSION = 1;
const META = 'system/vault.yaml';

/** A vault is a directory of Markdown/YAML files. This class is the only writer of vault files. */
export class Vault {
  root: string;
  meta: VaultMeta;

  private constructor(root: string, meta: VaultMeta) {
    this.root = root;
    this.meta = meta;
  }

  static isVault(dir: string) { return existsSync(join(dir, META)); }

  static create(dir: string, name?: string): Vault {
    const root = resolve(dir);
    if (Vault.isVault(root)) throw err('VAULT_EXISTS', `A vault already exists at ${root}`);
    if (existsSync(root) && readdirSync(root).filter((f) => !f.startsWith('.')).length > 0) {
      throw err('DIR_NOT_EMPTY', `Refusing to create a vault in a non-empty directory: ${root}`);
    }
    mkdirSync(root, { recursive: true });
    for (const d of VAULT_DIRS) mkdirSync(join(root, d), { recursive: true });
    const meta: VaultMeta = { vault_id: newId('v'), name: name ?? 'BrainVault', format_version: FORMAT_VERSION, created: nowIso() };
    atomicWrite(join(root, META), stringify(meta));
    atomicWrite(join(root, 'system/permissions.yaml'), stringify(DEFAULT_PERMISSIONS));
    atomicWrite(join(root, 'system/settings.yaml'), stringify(DEFAULT_SETTINGS));
    atomicWrite(join(root, 'brain/index.md'), `# ${meta.name}\n\nThis is a BrainOS vault: plain Markdown with YAML frontmatter.\nIt is readable with any text editor. See \`system/README.md\` for the format.\n`);
    atomicWrite(join(root, 'system/README.md'), VAULT_README);
    atomicWrite(join(root, 'templates/neuron.md'), `---\ntype: fact\ntitle: \nconfidence: 0.9\nimportance: 3\n---\n\n`);
    atomicWrite(join(root, '.gitignore'), '.brain-tmp-*\n');
    return new Vault(root, meta);
  }

  static open(dir: string): Vault {
    const root = resolve(dir);
    const metaPath = join(root, META);
    if (!existsSync(metaPath)) throw err('NOT_A_VAULT', `No vault at ${root} (missing ${META})`);
    const meta = parse(readFileSync(metaPath, 'utf8')) as VaultMeta;
    if (!meta?.vault_id) throw err('CORRUPT_VAULT', `${META} has no vault_id`);
    if (meta.format_version > FORMAT_VERSION) throw err('VAULT_TOO_NEW', `Vault format ${meta.format_version} is newer than supported ${FORMAT_VERSION}`);
    for (const d of VAULT_DIRS) mkdirSync(join(root, d), { recursive: true });
    recoverInterruptedWrites(root);
    return new Vault(root, meta);
  }

  path(rel: string) { return safeJoin(this.root, rel); }
  rel(abs: string) { return toRel(this.root, abs); }
  exists(rel: string) { return existsSync(this.path(rel)); }
  read(rel: string) { return readFileSync(this.path(rel), 'utf8'); }

  write(rel: string, content: string) {
    const abs = this.path(rel);
    atomicWrite(abs, content);
    return abs;
  }

  /** Move within the vault. Refuses to overwrite an existing target. */
  move(fromRel: string, toRelPath: string) {
    const from = this.path(fromRel), to = this.path(toRelPath);
    if (!existsSync(from)) throw err('NOT_FOUND', `No such file: ${fromRel}`);
    if (existsSync(to)) throw err('TARGET_EXISTS', `Target exists: ${toRelPath}`);
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
  }

  /** "Delete" = move to archive/deleted with a timestamp. Nothing is hard-deleted by the app. */
  softDelete(rel: string) {
    const stamp = nowIso().replace(/[:.]/g, '-');
    const target = `archive/deleted/${stamp}/${rel}`;
    this.move(rel, target);
    return target;
  }

  settings(): VaultSettings {
    const p = join(this.root, 'system/settings.yaml');
    const user = existsSync(p) ? (parse(readFileSync(p, 'utf8')) ?? {}) : {};
    return deepMerge(structuredClone(DEFAULT_SETTINGS), user) as VaultSettings;
  }

  /** List vault files (relative), skipping ignored dirs unless includeSystem. */
  listFiles(sub = '', opts: { includeSystem?: boolean } = {}): { path: string; size: number; mtime: number; dir: boolean }[] {
    const out: { path: string; size: number; mtime: number; dir: boolean }[] = [];
    const start = sub ? this.path(sub) : this.root;
    const walk = (d: string, depth: number) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.name.startsWith('.')) continue;
        const abs = join(d, e.name);
        const rel = this.rel(abs);
        if (e.isDirectory()) {
          if (!opts.includeSystem && depth === 0 && !sub && (e.name === 'system')) continue;
          out.push({ path: rel, size: 0, mtime: 0, dir: true });
          walk(abs, depth + 1);
        } else if (e.isFile()) {
          const st = statSync(abs);
          out.push({ path: rel, size: st.size, mtime: st.mtimeMs, dir: false });
        }
      }
    };
    walk(start, 0);
    return out;
  }
}

function deepMerge(a: any, b: any): any {
  if (typeof b !== 'object' || b === null || Array.isArray(b)) return b ?? a;
  for (const [k, v] of Object.entries(b)) a[k] = (typeof v === 'object' && v && !Array.isArray(v) && typeof a[k] === 'object') ? deepMerge(a[k], v) : v;
  return a;
}

const VAULT_README = `# Vault format

* Every file is UTF-8 Markdown (\`.md\`) or YAML. Open it with any editor.
* A **neuron** (atomic memory) is a Markdown file whose YAML frontmatter has \`id\` and \`type\`.
  The body is the memory content. Relationships are in the \`links\` list: \`{rel, to, status}\`.
* Projects live in \`projects/<slug>/\` with PROJECT.md, STATUS.md, TASKS.md, DECISIONS.md, sessions/, manuals/.
* \`inbox/proposals/\` holds AI- or rule-generated candidates awaiting review.
* \`system/history/<id>/\` holds prior versions of edited neurons.
* \`system/audit/\` holds per-device JSONL audit logs of tool activity.
* \`archive/\` holds deleted, imported-original and conflict-loser files. Nothing is hard-deleted.
* Search indexes and embeddings are NOT in the vault; each device rebuilds them locally.
`;
