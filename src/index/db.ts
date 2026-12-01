import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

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
];

export const SCHEMA_VERSION = MIGRATIONS.length;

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
