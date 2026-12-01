import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { existsSync, renameSync } from 'node:fs';

/**
 * Derived, per-device index. Safe to delete: `brain index rebuild` recreates it from the vault.
 * Never synced between devices.
 */
const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, mtime REAL NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL, project TEXT, indexed_at TEXT NOT NULL, parse_error TEXT);
  CREATE TABLE neurons (
    id TEXT PRIMARY KEY, path TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL,
    entity TEXT, topics TEXT, tags TEXT, created TEXT, updated TEXT, source TEXT, source_ref TEXT,
    confidence REAL, importance INTEGER, priority REAL, status TEXT, valid_from TEXT, valid_to TEXT, privacy TEXT,
    project TEXT, people TEXT, expires TEXT, superseded_by TEXT, provenance TEXT, hash TEXT);
  CREATE INDEX neurons_type ON neurons(type);
  CREATE INDEX neurons_project ON neurons(project);
  CREATE INDEX neurons_entity ON neurons(entity);
  CREATE TABLE id_dupes (id TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (id, path));
  CREATE TABLE edges (src TEXT NOT NULL, rel TEXT NOT NULL, dst TEXT NOT NULL, dst_ref TEXT, status TEXT NOT NULL, origin TEXT NOT NULL, path TEXT NOT NULL, note TEXT);
  CREATE INDEX edges_src ON edges(src);
  CREATE INDEX edges_dst ON edges(dst_ref);
  CREATE INDEX edges_path ON edges(path);
  CREATE TABLE docs (ref TEXT PRIMARY KEY, path TEXT NOT NULL, kind TEXT NOT NULL, project TEXT, title TEXT, heading TEXT, anchor TEXT, ord INTEGER, content TEXT, privacy TEXT, updated TEXT, frontmatter TEXT);
  CREATE INDEX docs_path ON docs(path);
  CREATE INDEX docs_project ON docs(project);
  CREATE VIRTUAL TABLE fts USING fts5(ref UNINDEXED, kind UNINDEXED, title, body, tags, tokenize = 'porter unicode61');
  CREATE TABLE embeddings (ref TEXT NOT NULL, model TEXT NOT NULL, hash TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (ref, model));
  `,
  // v2: aliases, link timestamps, graph-oriented indexes
  `
  ALTER TABLE neurons ADD COLUMN aliases TEXT;
  ALTER TABLE edges ADD COLUMN created TEXT;
  CREATE INDEX neurons_updated ON neurons(updated);
  CREATE INDEX neurons_status ON neurons(status);
  CREATE INDEX edges_rel ON edges(rel);
  `,
  // v3: FTS rowid → path map so re-indexing a file deletes its FTS rows by rowid (the FTS ref column is unindexed;
  // deleting by ref scanned the whole FTS table per file, making indexing O(n²)). Derived data is rebuilt.
  `
  CREATE TABLE fts_rows (rowid INTEGER PRIMARY KEY, path TEXT NOT NULL);
  CREATE INDEX fts_rows_path ON fts_rows(path);
  CREATE INDEX neurons_path ON neurons(path);
  CREATE INDEX neurons_ltitle ON neurons(lower(title));
  CREATE INDEX id_dupes_path ON id_dupes(path);
  DELETE FROM fts; DELETE FROM embeddings; DELETE FROM edges; DELETE FROM docs; DELETE FROM neurons; DELETE FROM id_dupes; DELETE FROM files;
  `,
  // v4: structure-aware chunks carry location, hierarchy and hash (provenance for retrieval). Rebuilds derived data.
  `
  ALTER TABLE docs ADD COLUMN start_line INTEGER;
  ALTER TABLE docs ADD COLUMN end_line INTEGER;
  ALTER TABLE docs ADD COLUMN hierarchy TEXT;
  ALTER TABLE docs ADD COLUMN chunk_hash TEXT;
  CREATE TABLE IF NOT EXISTS cache_stats (k TEXT PRIMARY KEY, hits INTEGER, misses INTEGER);
  DELETE FROM fts; DELETE FROM fts_rows; DELETE FROM embeddings; DELETE FROM edges; DELETE FROM docs; DELETE FROM neurons; DELETE FROM id_dupes; DELETE FROM files;
  `,
  // v5: read-only source analysis of project repositories (derived; rebuilt by `brain project reindex`).
  `
  CREATE TABLE code_files (project TEXT NOT NULL, path TEXT NOT NULL, lang TEXT, lines INTEGER, bytes INTEGER, hash TEXT, role TEXT, PRIMARY KEY (project, path));
  CREATE TABLE code_symbols (project TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, line INTEGER NOT NULL, exported INTEGER NOT NULL, signature TEXT);
  CREATE INDEX code_symbols_name ON code_symbols(name);
  CREATE INDEX code_symbols_pp ON code_symbols(project, path);
  CREATE TABLE code_imports (project TEXT NOT NULL, path TEXT NOT NULL, target TEXT NOT NULL, resolved TEXT, line INTEGER NOT NULL);
  CREATE INDEX code_imports_pp ON code_imports(project, path);
  CREATE INDEX code_imports_res ON code_imports(project, resolved);
  CREATE TABLE code_analysis (project TEXT PRIMARY KEY, repo TEXT, head TEXT, analyzed_at TEXT, files INTEGER, ms INTEGER);
  `,
  // v6: sync state (device-local): per-file version vectors, durable outbox/inbox of change records, sync metadata.
  `
  CREATE TABLE sync_state (path TEXT PRIMARY KEY, hash TEXT, size INTEGER, mtime REAL, vv TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
  CREATE TABLE sync_ops (op_id TEXT PRIMARY KEY, device TEXT NOT NULL, seq INTEGER NOT NULL, path TEXT NOT NULL, hash TEXT, size INTEGER, vv TEXT NOT NULL,
    deleted INTEGER NOT NULL, at TEXT NOT NULL, direction TEXT NOT NULL, status TEXT NOT NULL, error TEXT);
  CREATE INDEX sync_ops_status ON sync_ops(direction, status);
  CREATE TABLE sync_meta (key TEXT PRIMARY KEY, value TEXT);
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Open the derived index, recovering from corruption: if the file cannot be opened or fails `quick_check`, it is
 * moved aside (never deleted) and a fresh index is built from the vault. Nothing in index.db is a source of truth.
 */
export function openIndexSafe(dir: string): { db: DatabaseSync; recovered: string | null } {
  try {
    const db = openDb(dir);
    const r = (db.prepare('PRAGMA quick_check').get() as any)?.quick_check;
    if (r === 'ok') return { db, recovered: null };
    try { db.close(); } catch { /* ignore */ }
    return { db: rebuildAside(dir, `quick_check: ${String(r).slice(0, 200)}`), recovered: `quick_check: ${String(r).slice(0, 200)}` };
  } catch (e) {
    const why = (e as Error).message;
    if (!/malformed|not a database|corrupt|disk image|file is not/i.test(why)) throw e;
    return { db: rebuildAside(dir, why), recovered: why };
  }
}

function rebuildAside(dir: string, _why: string): DatabaseSync {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const suf of ['', '-wal', '-shm']) { const f = join(dir, `index.db${suf}`); if (existsSync(f)) renameSync(f, join(dir, `index.db.corrupt-${stamp}${suf}`)); }
  return openDb(dir);
}

const SYNC_TABLES = `
  CREATE TABLE IF NOT EXISTS sync_state (path TEXT PRIMARY KEY, hash TEXT, size INTEGER, mtime REAL, vv TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sync_ops (op_id TEXT PRIMARY KEY, device TEXT NOT NULL, seq INTEGER NOT NULL, path TEXT NOT NULL, hash TEXT, size INTEGER, vv TEXT NOT NULL,
    deleted INTEGER NOT NULL, at TEXT NOT NULL, direction TEXT NOT NULL, status TEXT NOT NULL, error TEXT);
  CREATE INDEX IF NOT EXISTS sync_ops_status ON sync_ops(direction, status);
  CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value TEXT);`;

/**
 * Device-local sync state (version vectors, outbox, cursors) in its own file, so rebuilding the disposable index never
 * loses it. On first open, state written by 0.7 (inside index.db) is moved here.
 */
export function openSyncDb(dir: string, index?: DatabaseSync): DatabaseSync {
  const db = new DatabaseSync(join(dir, 'sync.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  db.exec(SYNC_TABLES);
  const empty = !(db.prepare('SELECT 1 FROM sync_meta LIMIT 1').get() || db.prepare('SELECT 1 FROM sync_state LIMIT 1').get());
  if (index && empty) {
    const has = (t: string) => !!index.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t);
    if (has('sync_meta')) {
      db.exec('BEGIN');
      try {
        for (const t of ['sync_state', 'sync_ops', 'sync_meta']) {
          const rows = index.prepare(`SELECT * FROM ${t}`).all() as Record<string, any>[];
          if (!rows.length) continue;
          const cols = Object.keys(rows[0]);
          const ins = db.prepare(`INSERT OR REPLACE INTO ${t}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
          for (const r of rows) ins.run(...cols.map((c) => r[c]));
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      index.exec('DELETE FROM sync_state; DELETE FROM sync_ops; DELETE FROM sync_meta;');
    }
  }
  return db;
}

export function openDb(dir: string, file = 'index.db'): DatabaseSync {
  const db = new DatabaseSync(join(dir, file));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function migrate(db: DatabaseSync): number {
  const cur = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = cur; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return MIGRATIONS.length;
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
