import type { DatabaseSync } from 'node:sqlite';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontmatter } from '../core/frontmatter.ts';
import { sha256, nowIso, slugify } from '../core/ids.ts';
import { isTempFile } from '../core/atomic.ts';
import { tx } from './db.ts';
import type { Vault } from '../vault/vault.ts';
import type { Neuron } from '../neurons/schema.ts';

export type FileKind = 'neuron' | 'project' | 'manual' | 'handoff' | 'proposal' | 'note';
export interface IndexStats { scanned: number; indexed: number; removed: number; unchanged: number; errors: { path: string; error: string }[]; ms: number }

const INDEXED_EXT = /\.(md|markdown|txt)$/i;
/** Top-level folders that are not knowledge (derived, history, archive, raw inbox). */
const SKIP_TOP = new Set(['system', 'archive', 'templates', 'attachments']);
const WIKILINK = /\[\[([^\]|#\n]+)(?:#([^\]|\n]+))?(?:\|[^\]\n]*)?\]\]/g;
const MDLINK = /\[[^\]\n]*\]\((?!https?:|mailto:)([^)\s#]+\.md)(?:#[^)\s]*)?\)/g;

export function projectOf(rel: string): string | undefined {
  const m = /^projects\/([^/]+)\//.exec(rel);
  return m?.[1];
}

export function classify(rel: string, fm: Record<string, unknown>): FileKind {
  if (rel.startsWith('inbox/proposals/')) return 'proposal';
  if (fm.kind === 'handoff' || /^projects\/[^/]+\/sessions\//.test(rel)) return 'handoff';
  if (fm.kind === 'project' || /^projects\/[^/]+\/PROJECT\.md$/.test(rel)) return 'project';
  if (typeof fm.id === 'string' && typeof fm.type === 'string' && fm.kind === undefined) return 'neuron';
  if (rel.startsWith('manuals/') || /^projects\/[^/]+\/manuals\//.test(rel)) return 'manual';
  return 'note';
}

/** Split a Markdown body into heading sections (H1–H3) for section-level retrieval. */
export function splitSections(body: string, fallbackTitle: string): { heading: string; anchor: string; content: string }[] {
  const lines = body.split('\n');
  const out: { heading: string; anchor: string; content: string }[] = [];
  let heading = fallbackTitle, buf: string[] = [], inFence = false;
  const flush = () => {
    const content = buf.join('\n').trim();
    const substantive = buf.filter((l) => !/^#{1,6}\s/.test(l)).join('').trim();
    if (substantive) out.push({ heading, anchor: slugify(heading), content });
    buf = [];
  };
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) { flush(); heading = m[2]; buf.push(line); } else buf.push(line);
  }
  flush();
  // Disambiguate duplicate anchors.
  const seen = new Map<string, number>();
  for (const s of out) { const n = seen.get(s.anchor) ?? 0; seen.set(s.anchor, n + 1); if (n) s.anchor = `${s.anchor}-${n}`; }
  if (!out.length) out.push({ heading: fallbackTitle, anchor: slugify(fallbackTitle), content: body.trim() });
  return out;
}

export class Indexer {
  vault: Vault;
  db: DatabaseSync;
  onIndexed?: (refs: string[]) => void;
  constructor(vault: Vault, db: DatabaseSync) { this.vault = vault; this.db = db; }

  /** Walk the vault; (re)index changed files, drop removed ones. Incremental by mtime+size, then content hash. */
  scan(opts: { force?: boolean } = {}): IndexStats {
    const t0 = performance.now();
    const stats: IndexStats = { scanned: 0, indexed: 0, removed: 0, unchanged: 0, errors: [], ms: 0 };
    const seen = new Set<string>();
    const known = new Map<string, { hash: string; mtime: number; size: number }>();
    for (const r of this.db.prepare('SELECT path, hash, mtime, size FROM files').all() as any[]) known.set(r.path, r);
    const walk = (dir: string, depth: number) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.') || isTempFile(e.name)) continue;
        const abs = join(dir, e.name);
        if (e.isDirectory()) {
          if (depth === 0 && SKIP_TOP.has(e.name)) continue;
          if (e.name === 'raw' && dir.endsWith('inbox')) continue;
          if (e.name === 'node_modules') continue;
          walk(abs, depth + 1);
        } else if (e.isFile() && INDEXED_EXT.test(e.name)) {
          const rel = this.vault.rel(abs);
          seen.add(rel);
          stats.scanned++;
          const st = statSync(abs);
          const k = known.get(rel);
          if (!opts.force && k && k.mtime === st.mtimeMs && k.size === st.size) { stats.unchanged++; continue; }
          try {
            const text = readFileSync(abs, 'utf8');
            const hash = sha256(text);
            if (!opts.force && k && k.hash === hash) {
              this.db.prepare('UPDATE files SET mtime = ?, size = ? WHERE path = ?').run(st.mtimeMs, st.size, rel);
              stats.unchanged++; continue;
            }
            this.indexText(rel, text, st.mtimeMs, st.size);
            stats.indexed++;
          } catch (e) {
            stats.errors.push({ path: rel, error: (e as Error).message });
          }
        }
      }
    };
    walk(this.vault.root, 0);
    for (const path of known.keys()) if (!seen.has(path)) { this.removePath(path); stats.removed++; }
    if (stats.indexed || stats.removed) this.resolveEdges();
    stats.ms = Math.round(performance.now() - t0);
    this.db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run('last_scan', nowIso());
    return stats;
  }

  /** Index (or re-index) one file by vault-relative path. Used by watcher and store writes. */
  indexPath(rel: string): void {
    const abs = this.vault.path(rel);
    let text: string, st;
    try { text = readFileSync(abs, 'utf8'); st = statSync(abs); } catch { this.removePath(rel); this.resolveEdges(rel); return; }
    this.indexText(rel, text, st.mtimeMs, st.size);
    this.resolveEdges(rel);
  }

  removePath(rel: string): void {
    tx(this.db, () => this.clearPath(rel));
  }

  private clearPath(rel: string) {
    const db = this.db;
    const refs = db.prepare('SELECT id AS ref FROM neurons WHERE path = ? UNION SELECT ref FROM docs WHERE path = ?').all(rel, rel) as { ref: string }[];
    db.prepare('DELETE FROM fts WHERE rowid IN (SELECT rowid FROM fts_rows WHERE path = ?)').run(rel);
    db.prepare('DELETE FROM fts_rows WHERE path = ?').run(rel);
    for (const { ref } of refs) {
      db.prepare('DELETE FROM embeddings WHERE ref = ?').run(ref);
      db.prepare('UPDATE edges SET dst_ref = NULL WHERE dst_ref = ?').run(ref); // re-resolved after re-insert
    }
    db.prepare('UPDATE edges SET dst_ref = NULL WHERE dst_ref = ?').run(`doc:${rel}`);
    db.prepare('DELETE FROM neurons WHERE path = ?').run(rel);
    db.prepare('DELETE FROM docs WHERE path = ?').run(rel);
    db.prepare('DELETE FROM edges WHERE path = ?').run(rel);
    db.prepare('DELETE FROM id_dupes WHERE path = ?').run(rel);
    db.prepare('DELETE FROM files WHERE path = ?').run(rel);
  }

  private indexText(rel: string, text: string, mtime: number, size: number) {
    const db = this.db;
    const parsed = parseFrontmatter(text);
    const fm = parsed.data as Record<string, any>;
    const kind = classify(rel, fm);
    const project = (typeof fm.project === 'string' ? fm.project : undefined) ?? projectOf(rel);
    const refs: string[] = [];
    tx(db, () => {
      this.clearPath(rel);
      db.prepare('INSERT INTO files(path, hash, mtime, size, kind, project, indexed_at, parse_error) VALUES (?,?,?,?,?,?,?,?)')
        .run(rel, sha256(text), mtime, size, kind, project ?? null, nowIso(), parsed.error ?? null);

      if (kind === 'neuron') {
        const n = fm as Neuron;
        const existing = db.prepare('SELECT path FROM neurons WHERE id = ?').get(n.id) as { path: string } | undefined;
        if (existing) {
          // Same id in two files: typical after a sync conflict or a manual copy. Keep first, record both.
          db.prepare('INSERT OR IGNORE INTO id_dupes(id, path) VALUES (?, ?), (?, ?)').run(n.id, existing.path, n.id, rel);
          return;
        }
        const content = parsed.body.trim();
        db.prepare(`INSERT INTO neurons(id, path, type, title, content, entity, topics, tags, created, updated, source, source_ref, confidence,
          importance, priority, status, valid_from, valid_to, privacy, project, people, expires, superseded_by, provenance, hash, aliases)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          n.id, rel, String(n.type), String(n.title ?? n.id), content, str(n.entity), json(n.topics), json(n.tags), str(n.created), str(n.updated),
          str(n.source), str(n.source_ref), num(n.confidence, 0.7), num(n.importance, 3), num(n.priority, 0), str(n.status) ?? 'active',
          str(n.valid_from), str(n.valid_to), str(n.privacy) ?? 'normal', project ?? null, json(n.people), str(n.expires),
          str(n.superseded_by), json(n.provenance), sha256(text), json(Array.isArray(n.aliases) ? n.aliases : undefined));
        this.ftsInsert(rel, n.id, 'neuron', String(n.title ?? ''),
          content + (n.entity ? `\n${n.entity}` : ''), [n.type, ...(n.tags ?? []), ...(n.topics ?? []), ...(Array.isArray(n.aliases) ? n.aliases : []), n.project ?? '', ...(n.people ?? [])].join(' '));
        refs.push(n.id);
        const ins = db.prepare('INSERT INTO edges(src, rel, dst, status, origin, path, note) VALUES (?,?,?,?,?,?,?)');
        const insL = db.prepare('INSERT INTO edges(src, rel, dst, status, origin, path, note, created) VALUES (?,?,?,?,?,?,?,?)');
        for (const l of Array.isArray(n.links) ? n.links : []) {
          if (l && l.rel && l.to) insL.run(n.id, String(l.rel), String(l.to), l.status === 'proposed' ? 'proposed' : 'confirmed', 'frontmatter', rel, l.note ?? null, str(l.created));
        }
        if (n.superseded_by) ins.run(n.superseded_by, 'supersedes', n.id, 'confirmed', 'field', rel, null);
        for (const p of n.people ?? []) ins.run(n.id, 'related_to', String(p), 'confirmed', 'field', rel, null);
        for (const m of content.matchAll(WIKILINK)) ins.run(n.id, 'references', m[1].trim(), 'confirmed', 'wikilink', rel, null);
        return;
      }

      // Documents: index by section.
      const title = String(fm.title ?? fm.name ?? /^#\s+(.+)$/m.exec(parsed.body)?.[1] ?? rel.split('/').pop()!.replace(/\.\w+$/, ''));
      const privacy = str(fm.privacy) ?? 'normal';
      const updated = str(fm.updated) ?? str(fm.last_verified) ?? new Date(mtime).toISOString();
      const sections = splitSections(parsed.body, title);
      const docRef = `doc:${rel}`;
      sections.forEach((s, i) => {
        const ref = i === 0 && sections.length === 1 ? docRef : `${docRef}#${s.anchor}`;
        db.prepare('INSERT INTO docs(ref, path, kind, project, title, heading, anchor, ord, content, privacy, updated, frontmatter) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(ref, rel, kind, project ?? null, title, s.heading, s.anchor, i, s.content, privacy, updated, i === 0 ? JSON.stringify(fm) : null);
        if (kind !== 'proposal') {
          this.ftsInsert(rel, ref, kind, `${title} ${s.heading === title ? '' : s.heading}`.trim(), s.content,
            [kind, project ?? '', ...(Array.isArray(fm.tags) ? fm.tags : [])].join(' '));
        }
        refs.push(ref);
      });
      const ins = db.prepare('INSERT INTO edges(src, rel, dst, status, origin, path, note) VALUES (?,?,?,?,?,?,?)');
      for (const m of parsed.body.matchAll(WIKILINK)) ins.run(docRef, 'references', m[1].trim(), 'confirmed', 'wikilink', rel, null);
      for (const m of parsed.body.matchAll(MDLINK)) ins.run(docRef, 'references', `path:${resolveRelLink(rel, m[1])}`, 'confirmed', 'mdlink', rel, null);
      for (const l of Array.isArray(fm.links) ? fm.links : []) if (l?.rel && l?.to) ins.run(docRef, String(l.rel), String(l.to), l.status === 'proposed' ? 'proposed' : 'confirmed', 'frontmatter', rel, null);
    });
    this.onIndexed?.(refs);
  }

  private ftsInsert(path: string, ref: string, kind: string, title: string, body: string, tags: string) {
    const r = this.db.prepare('INSERT INTO fts(ref, kind, title, body, tags) VALUES (?,?,?,?,?)').run(ref, kind, title, body, tags);
    this.db.prepare('INSERT INTO fts_rows(rowid, path) VALUES (?, ?)').run(r.lastInsertRowid, path);
  }

  /**
   * Resolve edge targets (ids, titles, file stems, paths) to refs. Unresolved stay NULL -> reported by health.
   * With `path`, only that file's edges plus currently unresolved edges are processed (O(changed), not O(all edges)).
   */
  resolveEdges(path?: string): void {
    const db = this.db;
    const rows = (path
      ? db.prepare('SELECT rowid, dst FROM edges WHERE path = ? OR dst_ref IS NULL').all(path)
      : db.prepare('SELECT rowid, dst FROM edges').all()) as { rowid: number; dst: string }[];
    const byId = db.prepare('SELECT id FROM neurons WHERE id = ?');
    const byTitle = db.prepare('SELECT id FROM neurons WHERE lower(title) = lower(?) ORDER BY updated DESC LIMIT 1');
    const byPath = db.prepare('SELECT path FROM files WHERE path = ? OR path = ? LIMIT 1');
    const byStem = db.prepare("SELECT path FROM files WHERE path LIKE ? ESCAPE '\\' LIMIT 1");
    const upd = db.prepare('UPDATE edges SET dst_ref = ? WHERE rowid = ?');
    tx(db, () => {
      for (const r of rows) {
        let ref: string | null = null;
        const d = r.dst;
        if (d.startsWith('path:')) { const p = byPath.get(d.slice(5), d.slice(5)) as any; ref = p ? refForPath(db, p.path) : null; }
        else if (byId.get(d)) ref = d;
        else {
          const t = byTitle.get(d) as any;
          if (t) ref = t.id;
          else {
            const p = (byPath.get(d, d + '.md') ?? byStem.get('%/' + d.replace(/[%_\\]/g, '\\$&') + '.md')) as any;
            if (p) ref = refForPath(db, p.path);
          }
        }
        upd.run(ref, r.rowid);
      }
    });
  }
}

function refForPath(db: DatabaseSync, path: string): string {
  const n = db.prepare('SELECT id FROM neurons WHERE path = ?').get(path) as any;
  return n ? n.id : `doc:${path}`;
}

function resolveRelLink(from: string, link: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const seg of decodeURI(link).split('/')) {
    if (seg === '..') parts.pop(); else if (seg !== '.' && seg) parts.push(seg);
  }
  return parts.join('/');
}

const str = (v: unknown) => (v === undefined || v === null ? null : v instanceof Date ? v.toISOString() : String(v)) as any;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const json = (v: unknown) => (v === undefined || v === null ? null : JSON.stringify(v));
