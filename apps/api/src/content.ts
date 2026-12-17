import type { DB } from './db.js';
import type { Entry, EntryInput, EntryPatch, Mood } from './types.js';

interface EntryRow {
  id: number;
  user_id: string;
  title: string;
  content: string;
  mood: string | null;
  tags: string;
  pinned: number;
  created_at: string;
  updated_at: string;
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listEntries(
  db: DB,
  userId: string,
  opts: { q?: string; tag?: string; limit?: number; offset?: number } = {},
): { items: Entry[]; total: number } {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const q = (opts.q ?? '').trim().toLowerCase();
  const tag = (opts.tag ?? '').trim();

  const where: string[] = ['user_id = ?'];
  const args: Array<string | number> = [userId];
  if (q) {
    where.push('(lower(title) LIKE ? OR lower(content) LIKE ?)');
    const like = `%${q.replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
    args.push(like, like);
  }
  if (tag) {
    where.push("EXISTS (SELECT 1 FROM json_each(tags) WHERE json_each.value = ?)");
    args.push(tag);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const totalRow = db.prepare(`SELECT COUNT(*) as n FROM entries ${whereSql}`).get(...args) as { n: number };
  const rows = db
    .prepare(
      `SELECT * FROM entries ${whereSql} ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
    .all(...args, limit, offset) as unknown as EntryRow[];
  return { items: rows.map(toEntry), total: totalRow.n };
}

export function getEntry(db: DB, userId: string, id: number): Entry | null {
  const row = db.prepare('SELECT * FROM entries WHERE id = ? AND user_id = ?').get(id, userId) as
    | EntryRow
    | undefined;
  return row ? toEntry(row) : null;
}

export function createEntry(db: DB, userId: string, input: EntryInput): Entry {
  const now = new Date().toISOString();
  const title = (input.title ?? '').slice(0, 200);
  const content = (input.content ?? '').slice(0, 200_000);
  const mood = input.mood ?? null;
  const tags = JSON.stringify((input.tags ?? []).slice(0, 20));
  const pinned = input.pinned ? 1 : 0;
  const result = db
    .prepare(
      `INSERT INTO entries (user_id, title, content, mood, tags, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, title, content, mood, tags, pinned, now, now);
  return getEntry(db, userId, Number(result.lastInsertRowid))!;
}

export function updateEntry(db: DB, userId: string, id: number, patch: EntryPatch): Entry | null {
  const existing = getEntry(db, userId, id);
  if (!existing) return null;
  const next = {
    title: patch.title !== undefined ? patch.title.slice(0, 200) : existing.title,
    content: patch.content !== undefined ? patch.content.slice(0, 200_000) : existing.content,
    mood: patch.mood !== undefined ? patch.mood : existing.mood,
    tags: patch.tags !== undefined ? patch.tags.slice(0, 20) : existing.tags,
    pinned: patch.pinned !== undefined ? patch.pinned : existing.pinned,
  };
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE entries SET title = ?, content = ?, mood = ?, tags = ?, pinned = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
  ).run(next.title, next.content, next.mood, JSON.stringify(next.tags), next.pinned ? 1 : 0, now, id, userId);
  return getEntry(db, userId, id);
}

export function deleteEntry(db: DB, userId: string, id: number): boolean {
  return db.prepare('DELETE FROM entries WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function listTags(db: DB, userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT json_each.value as tag FROM entries, json_each(entries.tags)
       WHERE entries.user_id = ? ORDER BY tag ASC LIMIT 200`,
    )
    .all(userId) as Array<{ tag: string }>;
  return rows.map((r) => r.tag).filter(Boolean);
}

export function stats(db: DB, userId: string): { total: number; pinned: number; thisMonth: number } {
  const total = (db.prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ?').get(userId) as { n: number }).n;
  const pinned = (
    db.prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND pinned = 1').get(userId) as { n: number }
  ).n;
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const thisMonth = (
    db
      .prepare('SELECT COUNT(*) as n FROM entries WHERE user_id = ? AND created_at >= ?')
      .get(userId, monthStart.toISOString()) as { n: number }
  ).n;
  return { total, pinned, thisMonth };
}
