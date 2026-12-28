import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = DatabaseSync;

/**
 * Ordered schema migrations. Index + 1 is the resulting PRAGMA user_version.
 * Never edit an existing migration — append a new one instead.
 */
const migrations: Array<(db: DB) => void> = [
  // v1 — base entries table
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        mood TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_entries_user_updated ON entries (user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_entries_user_pinned ON entries (user_id, pinned DESC, updated_at DESC);
    `);
  },
  // v2 — entry date + soft delete
  (db) => {
    const cols = db.prepare(`PRAGMA table_info(entries)`).all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('entry_date')) db.exec(`ALTER TABLE entries ADD COLUMN entry_date TEXT`);
    if (!names.has('deleted_at')) db.exec(`ALTER TABLE entries ADD COLUMN deleted_at TEXT`);
    db.exec(`
      UPDATE entries SET entry_date = substr(created_at, 1, 10) WHERE entry_date IS NULL;
      CREATE INDEX IF NOT EXISTS idx_entries_user_entry_date ON entries (user_id, entry_date DESC);
      CREATE INDEX IF NOT EXISTS idx_entries_user_deleted ON entries (user_id, deleted_at);
    `);
  },
  // v3 — folders (nested) and entry.folder_id
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        parent_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_folders_user_parent ON folders (user_id, parent_id);
    `);
    const cols = db.prepare(`PRAGMA table_info(entries)`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'folder_id')) {
      db.exec(`ALTER TABLE entries ADD COLUMN folder_id INTEGER`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_entries_user_folder ON entries (user_id, folder_id);`);
  },
];

const ftsEnabled = new WeakSet<DB>();

function tableExists(db: DB, name: string): boolean {
  const row = db.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) as
    | { ok: number }
    | undefined;
  return Boolean(row);
}

function setupFts(db: DB): void {
  try {
    const hadFts = tableExists(db, 'entries_fts');
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
        title, content,
        content='entries',
        content_rowid='id',
        tokenize='trigram'
      );
      CREATE TRIGGER IF NOT EXISTS entries_fts_ai AFTER INSERT ON entries BEGIN
        INSERT INTO entries_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
      END;
      CREATE TRIGGER IF NOT EXISTS entries_fts_ad AFTER DELETE ON entries BEGIN
        INSERT INTO entries_fts(entries_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
      END;
      CREATE TRIGGER IF NOT EXISTS entries_fts_au AFTER UPDATE OF title, content ON entries BEGIN
        INSERT INTO entries_fts(entries_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
        INSERT INTO entries_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
      END;
    `);
    if (!hadFts) {
      db.exec(`INSERT INTO entries_fts(entries_fts) VALUES ('rebuild');`);
    }
    ftsEnabled.add(db);
  } catch (error) {
    console.warn('[db] FTS5 unavailable, falling back to LIKE search', error);
  }
}

export function hasFts(db: DB): boolean {
  return ftsEnabled.has(db);
}

export function openDatabase(path: string): DB {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  // Pre-migration databases were created before user_version existed.
  let current = version;
  if (current === 0 && tableExists(db, 'entries')) current = 1;

  for (let i = current; i < migrations.length; i++) {
    db.exec('BEGIN');
    try {
      migrations[i]?.(db);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  setupFts(db);
  return db;
}

/** Online-safe backup of the SQLite database (WAL friendly). */
export function backupDatabase(db: DB, destination: string): void {
  db.prepare('VACUUM INTO ?').run(destination);
}
