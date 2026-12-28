import { hasFts, type DB } from './db.js';
import type { Entry, EntryInput, EntryPatch, Folder, Mood, UpdateResult } from './types.js';

interface EntryRow {
  id: number;
  user_id: string;
  title: string;
  content: string;
  mood: string | null;
  tags: string;
  pinned: number;
  entry_date: string | null;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface FolderRow {
  id: number;
  user_id: string;
  name: string;
  parent_id: number | null;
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
    entryDate: row.entry_date || row.created_at.slice(0, 10),
    folderId: row.folder_id ?? null,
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

export type EntrySort = 'updated' | 'created' | 'entryDate' | 'title';

const ORDER_BY: Record<EntrySort, string> = {
  updated: 'pinned DESC, updated_at DESC, id DESC',
  created: 'pinned DESC, created_at DESC, id DESC',
  entryDate: 'pinned DESC, entry_date DESC, updated_at DESC, id DESC',
  title: "pinned DESC, lower(title) ASC, updated_at DESC, id DESC",
};

export function parseSort(value: string | undefined): EntrySort {
  return value === 'created' || value === 'entryDate' || value === 'title' ? value : 'updated';
}

/** All descendant folder ids of `folderId` (including itself), scoped to the user. */
function descendantFolderIds(db: DB, userId: string, folderId: number): number[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM folders WHERE id = ? AND user_id = ?
         UNION ALL
         SELECT f.id FROM folders f JOIN sub ON f.parent_id = sub.id WHERE f.user_id = ?
       )
       SELECT id FROM sub`,
    )
    .all(folderId, userId, userId) as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

export function listEntries(
  db: DB,
  userId: string,
  opts: {
    q?: string;
    tag?: string;
    pinned?: boolean;
    folderId?: number | null;
    includeSubfolders?: boolean;
    sort?: EntrySort;
    limit?: number;
    offset?: number;
  } = {},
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
  if (opts.folderId === null) {
    where.push('folder_id IS NULL');
  } else if (typeof opts.folderId === 'number') {
    const ids = opts.includeSubfolders === false ? [opts.folderId] : descendantFolderIds(db, userId, opts.folderId);
    if (ids.length === 0) return { items: [], total: 0 };
    where.push(`folder_id IN (${ids.map(() => '?').join(', ')})`);
    args.push(...ids);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  const totalRow = db.prepare(`SELECT COUNT(*) as n FROM entries ${whereSql}`).get(...args) as { n: number };
  const orderBy = ORDER_BY[optSort(opts.sort)];
  const rows = db
    .prepare(`SELECT * FROM entries ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
    .all(...args, limit, offset) as unknown as EntryRow[];
  return { items: rows.map(toEntry), total: totalRow.n };
}

function optSort(sort: EntrySort | undefined): EntrySort {
  return sort && sort in ORDER_BY ? sort : 'updated';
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

function resolveFolderId(db: DB, userId: string, folderId: number | null | undefined): number | null {
  if (folderId == null) return null;
  const row = db.prepare('SELECT id FROM folders WHERE id = ? AND user_id = ?').get(folderId, userId) as
    | { id: number }
    | undefined;
  return row ? row.id : null;
}

export function createEntry(db: DB, userId: string, input: EntryInput): Entry {
  const now = new Date().toISOString();
  const title = (input.title ?? '').slice(0, 200);
  const content = (input.content ?? '').slice(0, 200_000);
  const mood = input.mood ?? null;
  const tags = JSON.stringify((input.tags ?? []).slice(0, 20));
  const pinned = input.pinned ? 1 : 0;
  const entryDate = input.entryDate ?? todayDate();
  const folderId = resolveFolderId(db, userId, input.folderId);
  const result = db
    .prepare(
      `INSERT INTO entries (user_id, title, content, mood, tags, pinned, entry_date, folder_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, title, content, mood, tags, pinned, entryDate, folderId, now, now);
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
    folderId: patch.folderId !== undefined ? resolveFolderId(db, userId, patch.folderId) : existing.folderId,
  };
  let now = new Date().toISOString();
  // Keep updatedAt strictly increasing so optimistic concurrency can always tell revisions apart.
  if (now <= existing.updatedAt) {
    now = new Date(Date.parse(existing.updatedAt) + 1).toISOString();
  }
  db.prepare(
    `UPDATE entries SET title = ?, content = ?, mood = ?, tags = ?, pinned = ?, entry_date = ?, folder_id = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
  ).run(
    next.title,
    next.content,
    next.mood,
    JSON.stringify(next.tags),
    next.pinned ? 1 : 0,
    next.entryDate,
    next.folderId,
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

/* ------------------------------- folders ------------------------------- */

function toFolder(row: FolderRow, counts: Map<number, number>, children: Map<number | null, number[]>): Folder {
  let total = 0;
  const seen = new Set<number>();
  const stack = [row.id];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    total += counts.get(id) ?? 0;
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    count: counts.get(row.id) ?? 0,
    totalCount: total,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listFolders(db: DB, userId: string): Folder[] {
  const rows = db
    .prepare('SELECT * FROM folders WHERE user_id = ? ORDER BY lower(name) ASC, id ASC')
    .all(userId) as unknown as FolderRow[];
  const countRows = db
    .prepare(
      `SELECT folder_id as id, COUNT(*) as n FROM entries
       WHERE user_id = ? AND deleted_at IS NULL AND folder_id IS NOT NULL GROUP BY folder_id`,
    )
    .all(userId) as Array<{ id: number; n: number }>;
  const counts = new Map(countRows.map((r) => [r.id, r.n]));
  const children = new Map<number | null, number[]>();
  for (const row of rows) {
    const list = children.get(row.parent_id) ?? [];
    list.push(row.id);
    children.set(row.parent_id, list);
  }
  return rows.map((row) => toFolder(row, counts, children));
}

function getFolderRow(db: DB, userId: string, id: number): FolderRow | null {
  const row = db.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?').get(id, userId) as
    | FolderRow
    | undefined;
  return row ?? null;
}

function folderDepth(db: DB, userId: string, parentId: number | null): number {
  let depth = 0;
  let cursor = parentId;
  while (cursor != null && depth < 100) {
    const row = getFolderRow(db, userId, cursor);
    if (!row) break;
    depth++;
    cursor = row.parent_id;
  }
  return depth;
}

export const MAX_FOLDER_DEPTH = 5;

export function createFolder(
  db: DB,
  userId: string,
  input: { name: string; parentId?: number | null },
): Folder | { error: string } {
  const name = input.name.trim().slice(0, 80);
  if (!name) return { error: 'Folder name is required' };
  const parentId = input.parentId ?? null;
  if (parentId != null) {
    if (!getFolderRow(db, userId, parentId)) return { error: 'Parent folder not found' };
    if (folderDepth(db, userId, parentId) >= MAX_FOLDER_DEPTH - 1) return { error: 'Folder nesting is too deep' };
  }
  const now = new Date().toISOString();
  const result = db
    .prepare('INSERT INTO folders (user_id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, name, parentId, now, now);
  const id = Number(result.lastInsertRowid);
  return listFolders(db, userId).find((f) => f.id === id)!;
}

export function updateFolder(
  db: DB,
  userId: string,
  id: number,
  patch: { name?: string; parentId?: number | null },
): Folder | { error: string; status: number } {
  const existing = getFolderRow(db, userId, id);
  if (!existing) return { error: 'Folder not found', status: 404 };
  const name = patch.name !== undefined ? patch.name.trim().slice(0, 80) : existing.name;
  if (!name) return { error: 'Folder name is required', status: 400 };
  let parentId = existing.parent_id;
  if (patch.parentId !== undefined) {
    parentId = patch.parentId;
    if (parentId != null) {
      if (parentId === id) return { error: 'A folder cannot be moved into itself', status: 400 };
      if (!getFolderRow(db, userId, parentId)) return { error: 'Parent folder not found', status: 404 };
      if (descendantFolderIds(db, userId, id).includes(parentId)) {
        return { error: 'A folder cannot be moved into its own subfolder', status: 400 };
      }
      if (folderDepth(db, userId, parentId) >= MAX_FOLDER_DEPTH - 1) {
        return { error: 'Folder nesting is too deep', status: 400 };
      }
    }
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE folders SET name = ?, parent_id = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    name,
    parentId,
    now,
    id,
    userId,
  );
  return listFolders(db, userId).find((f) => f.id === id)!;
}

/**
 * Delete a folder. Its subfolders and entries are moved up to its parent
 * (or become unfiled for top-level folders); no content is deleted.
 */
export function deleteFolder(db: DB, userId: string, id: number): boolean {
  const existing = getFolderRow(db, userId, id);
  if (!existing) return false;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE folders SET parent_id = ? WHERE user_id = ? AND parent_id = ?').run(
      existing.parent_id,
      userId,
      id,
    );
    db.prepare('UPDATE entries SET folder_id = ? WHERE user_id = ? AND folder_id = ?').run(
      existing.parent_id,
      userId,
      id,
    );
    db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run(id, userId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return true;
}

/** Entries written on today's month-day in previous years ("On this day"). */
export function onThisDay(db: DB, userId: string, now = new Date()): Entry[] {
  const mmdd = todayDate(now).slice(5);
  const year = todayDate(now).slice(0, 4);
  const rows = db
    .prepare(
      `SELECT * FROM entries
       WHERE user_id = ? AND deleted_at IS NULL
         AND substr(COALESCE(entry_date, created_at), 6, 5) = ?
         AND substr(COALESCE(entry_date, created_at), 1, 4) <> ?
       ORDER BY COALESCE(entry_date, created_at) DESC, id DESC
       LIMIT 50`,
    )
    .all(userId, mmdd, year) as unknown as EntryRow[];
  return rows.map(toEntry);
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

export function exportFolders(db: DB, userId: string): Array<{ id: number; name: string; parentId: number | null }> {
  const rows = db
    .prepare('SELECT * FROM folders WHERE user_id = ? ORDER BY id ASC')
    .all(userId) as unknown as FolderRow[];
  return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parent_id }));
}

export interface ImportEntry {
  title?: string;
  content?: string;
  mood?: Mood;
  tags?: string[];
  pinned?: boolean;
  entryDate?: string;
  folderId?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ImportFolder {
  id: number;
  name: string;
  parentId?: number | null;
}

export function importEntries(
  db: DB,
  userId: string,
  entries: ImportEntry[],
  folders: ImportFolder[] = [],
): number {
  const now = new Date().toISOString();
  const folderIdMap = new Map<number, number>();
  db.exec('BEGIN');
  try {
    // Recreate folders, resolving parent ids to the newly inserted ids.
    const pending = [...folders];
    let guard = pending.length * pending.length + 10;
    while (pending.length && guard-- > 0) {
      const next: ImportFolder[] = [];
      for (const folder of pending) {
        const parentOld = folder.parentId ?? null;
        if (parentOld != null && !folderIdMap.has(parentOld)) {
          // Parent not yet created; retry on the next pass.
          next.push(folder);
          continue;
        }
        const parentNew = parentOld != null ? folderIdMap.get(parentOld) ?? null : null;
        const result = db
          .prepare('INSERT INTO folders (user_id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(userId, folder.name.trim().slice(0, 80) || 'Folder', parentNew, now, now);
        folderIdMap.set(folder.id, Number(result.lastInsertRowid));
      }
      if (next.length === pending.length) break;
      pending.splice(0, pending.length, ...next);
    }
    // Orphaned folders (parent missing from import) become root folders.
    for (const folder of pending) {
      const result = db
        .prepare('INSERT INTO folders (user_id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(userId, folder.name.trim().slice(0, 80) || 'Folder', null, now, now);
      folderIdMap.set(folder.id, Number(result.lastInsertRowid));
    }

    const insert = db.prepare(
      `INSERT INTO entries (user_id, title, content, mood, tags, pinned, entry_date, folder_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let count = 0;
    for (const input of entries) {
      const createdAt = input.createdAt && !Number.isNaN(Date.parse(input.createdAt)) ? input.createdAt : now;
      const updatedAt = input.updatedAt && !Number.isNaN(Date.parse(input.updatedAt)) ? input.updatedAt : createdAt;
      const folderId = input.folderId != null ? folderIdMap.get(input.folderId) ?? null : null;
      insert.run(
        userId,
        (input.title ?? '').slice(0, 200),
        (input.content ?? '').slice(0, 200_000),
        input.mood ?? null,
        JSON.stringify((input.tags ?? []).slice(0, 20)),
        input.pinned ? 1 : 0,
        input.entryDate ?? createdAt.slice(0, 10),
        folderId,
        createdAt,
        updatedAt,
      );
      count++;
    }
    db.exec('COMMIT');
    return count;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
