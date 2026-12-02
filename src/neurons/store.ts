import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { newId, nowIso, slugify } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { TYPE_FOLDERS } from '../vault/layout.ts';
import type { Vault } from '../vault/vault.ts';
import type { Indexer } from '../index/indexer.ts';
import { validateNeuron, validateRel, type Neuron, type NeuronInput, type Link, type Provenance } from './schema.ts';

const FIELD_ORDER: (keyof Neuron)[] = ['id', 'type', 'title', 'aliases', 'entity', 'project', 'people', 'topics', 'tags', 'status', 'confidence',
  'importance', 'priority', 'privacy', 'created', 'updated', 'valid_from', 'valid_to', 'expires', 'source', 'source_ref', 'superseded_by', 'provenance', 'links'];

/** Project-scoped neurons live with their project so a project folder is self-contained. */
export function neuronFolder(n: Pick<Neuron, 'type' | 'project'>): string {
  if (n.project) return `projects/${n.project}/memory/${n.type}`;
  return TYPE_FOLDERS[n.type] ?? `brain/neurons/${n.type}`;
}

export function serializeNeuron(n: Neuron): string {
  const fm: Record<string, unknown> = {};
  for (const k of FIELD_ORDER) if (k !== 'content') fm[k] = n[k];
  return serializeFrontmatter(fm, `\n${n.content.trim()}\n`);
}

/** Source of truth = Markdown files. The index is updated synchronously after each write. */
export class NeuronStore {
  vault: Vault;
  db: DatabaseSync;
  indexer: Indexer;
  constructor(vault: Vault, db: DatabaseSync, indexer: Indexer) { this.vault = vault; this.db = db; this.indexer = indexer; }

  create(input: NeuronInput, prov: Omit<Provenance, 'at'>): Neuron {
    const now = nowIso();
    const n: Neuron = {
      id: newId('n'), type: input.type, title: input.title.trim(), content: (input.content ?? '').trim(),
      entity: input.entity, aliases: input.aliases, topics: input.topics, tags: input.tags, created: now, updated: now,
      source: input.source, source_ref: input.source_ref, confidence: input.confidence ?? (prov.by === 'user' ? 0.95 : 0.6),
      importance: input.importance ?? 3, priority: input.priority, status: input.status ?? 'active',
      valid_from: input.valid_from, valid_to: input.valid_to, privacy: input.privacy ?? 'normal', project: input.project,
      people: input.people, expires: input.expires, superseded_by: input.superseded_by,
      provenance: [...(input.provenance ?? []), { ...prov, at: now }], links: input.links,
    };
    validateNeuron(n);
    if (n.project && !this.vault.exists(`projects/${n.project}/PROJECT.md`)) throw err('NO_SUCH_PROJECT', `Project not found: ${n.project}`);
    for (const l of n.links ?? []) this.assertTarget(l.to);
    const rel = `${neuronFolder(n)}/${slugify(n.title, 50)}--${n.id.slice(-8)}.md`;
    this.vault.write(rel, serializeNeuron(n));
    this.indexer.indexPath(rel);
    return n;
  }

  pathOf(id: string): string {
    const row = this.db.prepare('SELECT path FROM neurons WHERE id = ?').get(id) as { path: string } | undefined;
    if (!row) throw err('NOT_FOUND', `No neuron with id ${id}`);
    return row.path;
  }

  /** Read from the file (source of truth), not the index. */
  get(id: string): Neuron & { path: string } {
    const path = this.pathOf(id);
    const { data, body } = parseFrontmatter<Neuron>(this.vault.read(path));
    return { ...data, content: body.trim(), path };
  }

  /**
   * Update fields. Snapshots the previous version to system/history/<id>/.
   * `expectedUpdated` enables optimistic concurrency (rejects if the file changed since it was read).
   */
  update(id: string, patch: Partial<Neuron>, prov: Omit<Provenance, 'at'>, expectedUpdated?: string): Neuron {
    const cur = this.get(id);
    if (expectedUpdated && cur.updated !== expectedUpdated) throw err('CONFLICT', `Neuron ${id} changed since ${expectedUpdated} (now ${cur.updated})`);
    const forbidden = ['id', 'created', 'provenance', 'path'];
    for (const k of Object.keys(patch)) if (forbidden.includes(k)) throw err('VALIDATION', `Field ${k} cannot be patched`);
    const { path, ...prev } = cur;
    const now = nowIso();
    const next: Neuron = { ...prev, ...patch, id: cur.id, created: cur.created, updated: now, provenance: [...(cur.provenance ?? []), { ...prov, at: now, via: 'update' }] };
    validateNeuron(next);
    for (const l of patch.links ?? []) this.assertTarget(l.to);
    this.snapshot(cur.id, path);
    this.vault.write(path, serializeNeuron(next));
    this.indexer.indexPath(path);
    return next;
  }

  link(src: string, rel: string, dst: string, prov: Omit<Provenance, 'at'>, status: Link['status'] = 'confirmed', note?: string): Neuron {
    validateRel(rel);
    this.assertTarget(dst);
    const cur = this.get(src);
    const links = [...(cur.links ?? [])];
    const existing = links.find((l) => l.rel === rel && l.to === dst);
    if (existing) { if (existing.status === status) return cur; existing.status = status; }
    else links.push({ rel, to: dst, status, created: nowIso(), ...(note ? { note } : {}) });
    return this.update(src, { links }, prov);
  }

  unlink(src: string, rel: string, dst: string, prov: Omit<Provenance, 'at'>): Neuron {
    const cur = this.get(src);
    const links = (cur.links ?? []).filter((l) => !(l.rel === rel && l.to === dst));
    if (links.length === (cur.links ?? []).length) throw err('NOT_FOUND', 'No such link');
    return this.update(src, { links }, prov);
  }

  /** Mark `oldId` superseded by `newId`; history is preserved, nothing is deleted. */
  supersede(oldId: string, newId: string, prov: Omit<Provenance, 'at'>): void {
    this.get(newId);
    this.update(oldId, { status: 'superseded', superseded_by: newId }, prov);
  }

  /** Soft delete: moves the file to archive/deleted. Requires caller to hold delete permission. */
  archive(id: string): string {
    const path = this.pathOf(id);
    this.snapshot(id, path);
    const target = this.vault.softDelete(path);
    this.indexer.indexPath(path);
    return target;
  }

  /** Neurons that were archived (soft-deleted) and can be restored. */
  listArchived(limit = 200): { id: string; title: string; type: string; archived_at: string; path: string; original: string }[] {
    const root = this.vault.path('archive/deleted');
    if (!existsSync(root)) return [];
    const out: { id: string; title: string; type: string; archived_at: string; path: string; original: string }[] = [];
    for (const stamp of readdirSync(root).sort().reverse()) {
      const walk = (rel: string) => {
        for (const e of readdirSync(this.vault.path(rel), { withFileTypes: true })) {
          const r = `${rel}/${e.name}`;
          if (e.isDirectory()) walk(r);
          else if (e.name.endsWith('.md') && out.length < limit) {
            const { data } = parseFrontmatter<any>(this.vault.read(r));
            if (data.id && data.type) out.push({ id: data.id, title: data.title, type: data.type, archived_at: stamp, path: r, original: r.split('/').slice(3).join('/') });
          }
        }
      };
      walk(`archive/deleted/${stamp}`);
    }
    return out;
  }

  /** Move an archived neuron back to its original location (refuses if the id or path is in use). */
  restore(archivedPath: string): Neuron & { path: string } {
    if (!/^archive\/deleted\/[^/]+\/.+\.md$/.test(archivedPath)) throw err('VALIDATION', 'not an archived neuron path');
    const { data } = parseFrontmatter<any>(this.vault.read(archivedPath));
    if (!data.id) throw err('VALIDATION', 'archived file is not a neuron');
    if (this.db.prepare('SELECT 1 FROM neurons WHERE id = ?').get(data.id)) throw err('CONFLICT', `A neuron with id ${data.id} already exists`);
    const original = archivedPath.split('/').slice(3).join('/');
    this.vault.move(archivedPath, original);
    this.indexer.indexPath(original);
    return this.get(data.id);
  }

  history(id: string): { at: string; path: string }[] {
    const dir = this.vault.path(`system/history/${id}`);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.md')).sort().reverse()
      .map((f) => ({ at: f.replace(/\.md$/, ''), path: `system/history/${id}/${f}` }));
  }

  readVersion(id: string, at: string): string {
    if (!/^[\w-]+$/.test(at)) throw err('INVALID_PATH', 'bad version');
    return this.vault.read(`system/history/${id}/${at}.md`);
  }

  list(filter: { type?: string; project?: string; status?: string; limit?: number; offset?: number } = {}): any[] {
    const where: string[] = [], args: any[] = [];
    if (filter.type) { where.push('type = ?'); args.push(filter.type); }
    if (filter.project) { where.push('project = ?'); args.push(filter.project); }
    if (filter.status) { where.push('status = ?'); args.push(filter.status); }
    const sql = `SELECT id, type, title, project, status, importance, confidence, privacy, updated, path, tags, provenance FROM neurons
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated DESC LIMIT ? OFFSET ?`;
    return (this.db.prepare(sql).all(...args, Math.min(filter.limit ?? 50, 500), filter.offset ?? 0) as any[]).map(({ provenance, ...r }) => ({ ...r, origin: originOf(provenance), tags: (() => { try { return JSON.parse(r.tags ?? '[]') ?? []; } catch { return []; } })() }));
  }

  private snapshot(id: string, path: string) {
    const stamp = nowIso().replace(/[:.]/g, '-');
    this.vault.write(`system/history/${id}/${stamp}.md`, readFileSync(join(this.vault.root, path), 'utf8'));
  }

  private assertTarget(to: string) {
    if (to.startsWith('n_')) {
      if (!this.db.prepare('SELECT 1 FROM neurons WHERE id = ?').get(to)) throw err('NOT_FOUND', `Link target not found: ${to}`);
    }
    // Non-id targets (titles, doc paths) are allowed; unresolved ones are reported by health checks.
  }
}

/** Where a memory came from, for the Memory center: manual (typed by you), ai (proposed by a model), agent (an MCP client), captured (quick capture, phone, import, extension). */
export function originOf(provenanceJson: string | null): 'manual' | 'ai' | 'agent' | 'captured' {
  let p: any[] = []; try { p = JSON.parse(provenanceJson ?? '[]') ?? []; } catch { /* unknown */ }
  const f = p[0] ?? {};
  if (f.provider || f.model || f.via === 'ai-extract' || f.agent === 'ai-assistant') return 'ai';
  if (f.by === 'agent') return 'agent';
  if (f.by === 'import' || ['quick capture', 'phone capture', 'import', 'extension'].includes(f.via)) return 'captured';
  return 'manual';
}
