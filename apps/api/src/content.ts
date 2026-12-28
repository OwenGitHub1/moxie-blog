import { hasFts, type DB } from './db.js';
import type { Entry, EntryInput, EntryPatch, Mood, UpdateResult } from './types.js';

interface EntryRow {
  id: number;
  user_id: string;
  title: string;
  content: string;
  mood: string | null;
  tags: string;
  pinned: number;
  entry_date: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function parseTags(raw: string): string[] {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string').slice(0, 20) : [];
  } catch {
    return [];
  }
}

function parseMood(value: string | null): Mood {
  const allowed = new Set(['calm', 'happy', 'sad', 'tired', 'grateful', 'anxious']);
  return value && allowed.has(value) ? (value as Mood) : null;
}

function toEntry(row: EntryRow): Entry {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    content: row.content,
    mood: parseMood(row.mood),
    tags: parseTags(row.tags),
    pinned: row.pinned === 1,
    entryDate: row.entry_date || row.created_at.slice(0, 10),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export function todayDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function ftsPhrase(q: string): string {
  return `"${q.replace(/"/g, '""')}"`;
}

export function listEntries(
  db: DB,
  userId: string,
  opts: { q?: string; tag?: string; pinned?: boolean; limit?: number; offset?: number } = {},
): { items: Entry[]; total: number } {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const q = (opts.q ?? '').trim();
  const tag = (opts.tag ?? '').trim();

  const where: string[] = ['user_id = ?', 'deleted_at IS NULL'];
  const args: Array<string | number> = [userId];
  if (q) {
    // FTS5 trigram needs >= 3 characters; shorter queries (and CJK 1-2 char queries) use LIKE.
    if (hasFts(db) && q.length >= 3) {
      where.push('id IN (SELECT rowid FROM entries_fts WHERE entries_fts MATCH ?)');
      args.push(ftsPhrase(q));
    } else {
      where.push("(lower(title) LIKE ? ESCAPE '\\' OR lower(content) LIKE ? ESCAPE '\\')");
      const like = `%${escapeLike(q.toLowerCase())}%`;
      args.push(like, like);
    }
  }
  if (tag) {
    where.push('EXISTS (SELECT 1 FROM json_each(tags) WHERE json_each.value = ?)');
    args.push(tag);
  }
  if (opts.pinned) where.push('pinned = 1');

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const totalRow = db.prepare(`SELECT COUNT(*) as n FROM entries ${whereSql}`).get(...args) as { n: number };
  const rows = db
    .prepare(`SELECT * FROM entries ${whereSql} ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset) as unknown as EntryRow[];
  return { items: rows.map(toEntry), total: totalRow.n };
}

export function listTrash(
  db: DB,
  userId: string,
  opts: { limit?: number; offset?: number } = {},
): { items: Entry[]; total: number } {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const totalRow = db
    .prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND deleted_at IS NOT NULL')
    .get(userId) as { n: number };
  const rows = db
    .prepare(
      `SELECT * FROM entries WHERE user_id = ? AND deleted_at IS NOT NULL
       ORDER BY deleted_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(userId, limit, offset) as unknown as EntryRow[];
  return { items: rows.map(toEntry), total: totalRow.n };
}

export function getEntry(db: DB, userId: string, id: number): Entry | null {
  const row = db
    .prepare('SELECT * FROM entries WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as EntryRow | undefined;
  return row ? toEntry(row) : null;
}

export function createEntry(db: DB, userId: string, input: EntryInput): Entry {
  const now = new Date().toISOString();
  const title = (input.title ?? '').slice(0, 200);
  const content = (input.content ?? '').slice(0, 200_000);
  const mood = input.mood ?? null;
  const tags = JSON.stringify((input.tags ?? []).slice(0, 20));
  const pinned = input.pinned ? 1 : 0;
  const entryDate = input.entryDate ?? todayDate();
  const result = db
    .prepare(
      `INSERT INTO entries (user_id, title, content, mood, tags, pinned, entry_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, title, content, mood, tags, pinned, entryDate, now, now);
  return getEntry(db, userId, Number(result.lastInsertRowid))!;
}

export function updateEntry(db: DB, userId: string, id: number, patch: EntryPatch): UpdateResult {
  const existing = getEntry(db, userId, id);
  if (!existing) return { status: 'not_found' };
  if (patch.expectedUpdatedAt && patch.expectedUpdatedAt !== existing.updatedAt) {
    return { status: 'conflict', entry: existing };
  }
  const next = {
    title: patch.title !== undefined ? patch.title.slice(0, 200) : existing.title,
    content: patch.content !== undefined ? patch.content.slice(0, 200_000) : existing.content,
    mood: patch.mood !== undefined ? patch.mood : existing.mood,
    tags: patch.tags !== undefined ? patch.tags.slice(0, 20) : existing.tags,
    pinned: patch.pinned !== undefined ? patch.pinned : existing.pinned,
    entryDate: patch.entryDate !== undefined ? patch.entryDate : existing.entryDate,
  };
  let now = new Date().toISOString();
  // Keep updatedAt strictly increasing so optimistic concurrency can always tell revisions apart.
  if (now <= existing.updatedAt) {
    now = new Date(Date.parse(existing.updatedAt) + 1).toISOString();
  }
  db.prepare(
    `UPDATE entries SET title = ?, content = ?, mood = ?, tags = ?, pinned = ?, entry_date = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
  ).run(
    next.title,
    next.content,
    next.mood,
    JSON.stringify(next.tags),
    next.pinned ? 1 : 0,
    next.entryDate,
    now,
    id,
    userId,
  );
  return { status: 'ok', entry: getEntry(db, userId, id)! };
}

/** Soft delete: moves the entry to the trash. */
export function deleteEntry(db: DB, userId: string, id: number): boolean {
  const now = new Date().toISOString();
  return (
    db
      .prepare('UPDATE entries SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .run(now, id, userId).changes > 0
  );
}

export function restoreEntry(db: DB, userId: string, id: number): Entry | null {
  const result = db
    .prepare('UPDATE entries SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL')
    .run(id, userId);
  if (result.changes === 0) return null;
  return getEntry(db, userId, id);
}

/** Permanently delete a single trashed entry. */
export function purgeEntry(db: DB, userId: string, id: number): boolean {
  return (
    db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL').run(id, userId).changes > 0
  );
}

export function emptyTrash(db: DB, userId: string): number {
  return Number(
    db.prepare('DELETE FROM entries WHERE user_id = ? AND deleted_at IS NOT NULL').run(userId).changes,
  );
}

export function listTags(db: DB, userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT json_each.value as tag FROM entries, json_each(entries.tags)
       WHERE entries.user_id = ? AND entries.deleted_at IS NULL ORDER BY tag ASC LIMIT 200`,
    )
    .all(userId) as Array<{ tag: string }>;
  return rows.map((r) => r.tag).filter(Boolean);
}

export interface Stats {
  total: number;
  pinned: number;
  thisMonth: number;
  trashed: number;
  streak: number;
  activity: Array<{ date: string; count: number }>;
}

export function stats(db: DB, userId: string): Stats {
  const total = (
    db.prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND deleted_at IS NULL').get(userId) as { n: number }
  ).n;
  const pinned = (
    db
      .prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND pinned = 1 AND deleted_at IS NULL')
      .get(userId) as { n: number }
  ).n;
  const trashed = (
    db.prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND deleted_at IS NOT NULL').get(userId) as {
      n: number;
    }
  ).n;
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const thisMonth = (
    db
      .prepare(
        'SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND deleted_at IS NULL AND created_at >= ?',
      )
      .get(userId, monthStart.toISOString()) as { n: number }
  ).n;

  const dayRows = db
    .prepare(
      `SELECT COALESCE(entry_date, substr(created_at, 1, 10)) as d, COUNT(*) as n
       FROM entries WHERE user_id = ? AND deleted_at IS NULL GROUP BY d ORDER BY d DESC`,
    )
    .all(userId) as Array<{ d: string; n: number }>;
  const counts = new Map(dayRows.map((r) => [r.d, r.n]));

  // Writing streak: consecutive days with at least one entry, ending today or yesterday.
  let streak = 0;
  const cursor = new Date();
  if (!counts.has(todayDate(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (counts.has(todayDate(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  // Activity for the last 365 days (inclusive of today), for a heatmap.
  const activity: Array<{ date: string; count: number }> = [];
  const start = new Date();
  start.setDate(start.getDate() - 364);
  for (let i = 0; i < 365; i++) {
    const date = todayDate(start);
    activity.push({ date, count: counts.get(date) ?? 0 });
    start.setDate(start.getDate() + 1);
  }

  return { total, pinned, thisMonth, trashed, streak, activity };
}

export function exportEntries(db: DB, userId: string): Entry[] {
  const rows = db
    .prepare('SELECT * FROM entries WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC')
    .all(userId) as unknown as EntryRow[];
  return rows.map(toEntry);
}

export interface ImportEntry {
  title?: string;
  content?: string;
  mood?: Mood;
  tags?: string[];
  pinned?: boolean;
  entryDate?: string;
  createdAt?: string;
  updatedAt?: string;
}

export function importEntries(db: DB, userId: string, entries: ImportEntry[]): number {
  const insert = db.prepare(
    `INSERT INTO entries (user_id, title, content, mood, tags, pinned, entry_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = new Date().toISOString();
  let count = 0;
  db.exec('BEGIN');
  try {
    for (const input of entries) {
      const createdAt = input.createdAt && !Number.isNaN(Date.parse(input.createdAt)) ? input.createdAt : now;
      const updatedAt = input.updatedAt && !Number.isNaN(Date.parse(input.updatedAt)) ? input.updatedAt : createdAt;
      insert.run(
        userId,
        (input.title ?? '').slice(0, 200),
        (input.content ?? '').slice(0, 200_000),
        input.mood ?? null,
        JSON.stringify((input.tags ?? []).slice(0, 20)),
        input.pinned ? 1 : 0,
        input.entryDate ?? createdAt.slice(0, 10),
        createdAt,
        updatedAt,
      );
      count++;
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return count;
}
