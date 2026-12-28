import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { openDatabase, backupDatabase } from '../src/db.js';
import { parseListInt } from '../src/app.js';
import {
  createEntry,
  createFolder,
  deleteEntry,
  deleteFolder,
  exportFolders,
  listFolders,
  onThisDay,
  updateFolder,
  emptyTrash,
  exportEntries,
  getEntry,
  importEntries,
  listEntries,
  listTags,
  listTrash,
  purgeEntry,
  restoreEntry,
  stats,
  updateEntry,
} from '../src/content.js';
import { entryInputSchema, entryPatchSchema } from '../src/validate.js';

// Build an app with a fake auth middleware by mounting routes manually.
function makeApp() {
  const db = openDatabase(':memory:');
  const app = new Hono<{ Variables: { user: { userID: string } } }>();
  app.use('*', async (c, next) => {
    c.set('user', { userID: 'user-1' } as never);
    await next();
  });
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    return c.json({ error: 'err' }, 500);
  });
  app.get('/api/entries', (c) =>
    c.json(
      listEntries(db, c.get('user').userID, {
        q: c.req.query('q') ?? '',
        tag: c.req.query('tag') ?? '',
        pinned: c.req.query('pinned') === '1',
        limit: parseListInt(c.req.query('limit'), 50, 1, 100),
        offset: parseListInt(c.req.query('offset'), 0, 0, 1_000_000),
      }),
    ),
  );
  app.post('/api/entries', async (c) => {
    const body = entryInputSchema.parse(await c.req.json());
    return c.json(createEntry(db, c.get('user').userID, body), 201);
  });
  app.get('/api/entries/:id', (c) => {
    const entry = getEntry(db, c.get('user').userID, Number(c.req.param('id')));
    if (!entry) return c.json({ error: 'not found' }, 404);
    return c.json(entry);
  });
  app.patch('/api/entries/:id', async (c) => {
    const body = entryPatchSchema.parse(await c.req.json());
    const result = updateEntry(db, c.get('user').userID, Number(c.req.param('id')), body);
    if (result.status === 'not_found') return c.json({ error: 'not found' }, 404);
    if (result.status === 'conflict') return c.json({ error: 'conflict', entry: result.entry }, 409);
    return c.json(result.entry);
  });
  app.delete('/api/entries/:id', (c) => {
    const ok = deleteEntry(db, c.get('user').userID, Number(c.req.param('id')));
    if (!ok) return c.json({ error: 'not found' }, 404);
    return c.json({ ok: true });
  });
  app.get('/api/tags', (c) => c.json({ items: listTags(db, c.get('user').userID) }));
  app.get('/api/stats', (c) => c.json(stats(db, c.get('user').userID)));
  return { app, db };
}

test('create, list, update, delete entry', async () => {
  const { app } = makeApp();
  const created = await app.request('/api/entries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Hello', content: 'World', mood: 'calm', tags: ['life'] }),
  });
  assert.equal(created.status, 201);
  const entry = (await created.json()) as { id: number; title: string; mood: string; tags: string[] };
  assert.equal(entry.title, 'Hello');
  assert.equal(entry.mood, 'calm');
  assert.deepEqual(entry.tags, ['life']);

  const list = await app.request('/api/entries');
  const data = (await list.json()) as { total: number; items: Array<{ id: number }> };
  assert.equal(data.total, 1);
  assert.equal(data.items[0].id, entry.id);

  const patched = await app.request(`/api/entries/${entry.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Hi', pinned: true }),
  });
  assert.equal(patched.status, 200);
  const updated = (await patched.json()) as { title: string; pinned: boolean };
  assert.equal(updated.title, 'Hi');
  assert.equal(updated.pinned, true);

  const tags = (await (await app.request('/api/tags')).json()) as { items: string[] };
  assert.deepEqual(tags.items, ['life']);

  const del = await app.request(`/api/entries/${entry.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const list2 = (await (await app.request('/api/entries')).json()) as { total: number };
  assert.equal(list2.total, 0);
});

test('entries are isolated by user', async () => {
  const db = openDatabase(':memory:');
  createEntry(db, 'user-a', { title: 'A' });
  createEntry(db, 'user-b', { title: 'B' });
  const a = listEntries(db, 'user-a', {});
  const b = listEntries(db, 'user-b', {});
  assert.equal(a.total, 1);
  assert.equal(a.items[0].title, 'A');
  assert.equal(b.total, 1);
  assert.equal(b.items[0].title, 'B');
});

test('limit and offset are validated and paginate', () => {
  const db = openDatabase(':memory:');
  for (let i = 0; i < 5; i++) createEntry(db, 'u', { title: `Entry ${i}` });
  const page = listEntries(db, 'u', { limit: 2, offset: 2 });
  assert.equal(page.total, 5);
  assert.equal(page.items.length, 2);

  assert.equal(parseListInt(undefined, 50, 1, 100), 50);
  assert.equal(parseListInt('abc', 50, 1, 100), 50);
  assert.equal(parseListInt('NaN', 50, 1, 100), 50);
  assert.equal(parseListInt('-5', 50, 1, 100), 1);
  assert.equal(parseListInt('999', 50, 1, 100), 100);
  assert.equal(parseListInt('2.9', 50, 1, 100), 2);
});

test('pinned, tag and search filters run server-side', () => {
  const db = openDatabase(':memory:');
  const a = createEntry(db, 'u', { title: 'Morning pages', content: 'quiet rain', tags: ['life'], pinned: true });
  createEntry(db, 'u', { title: 'Work notes', content: 'deadline friday', tags: ['work'] });
  createEntry(db, 'u', { title: '中文日记', content: '今天很安静', tags: ['life'] });

  assert.equal(a.pinned, true);
  assert.equal(listEntries(db, 'u', { pinned: true }).total, 1);
  assert.equal(listEntries(db, 'u', { tag: 'life' }).total, 2);
  assert.equal(listEntries(db, 'u', { q: 'rain' }).total, 1);
  assert.equal(listEntries(db, 'u', { q: 'deadline' }).total, 1);
  // Short CJK query falls back to LIKE
  assert.equal(listEntries(db, 'u', { q: '安静' }).total, 1);
  // Long CJK query uses FTS5 trigram when available
  assert.equal(listEntries(db, 'u', { q: '今天很安静' }).total, 1);
  // Special characters must not break the query
  assert.equal(listEntries(db, 'u', { q: '"quoted"' }).total, 0);
});

test('entry date is stored and validated', () => {
  const db = openDatabase(':memory:');
  const e = createEntry(db, 'u', { title: 'Yesterday', entryDate: '2026-12-27' });
  assert.equal(e.entryDate, '2026-12-27');
  assert.equal(entryInputSchema.safeParse({ entryDate: '2026-02-30' }).success, false);
  assert.equal(entryInputSchema.safeParse({ entryDate: '2026-12-27' }).success, true);
});

test('soft delete, trash, restore and purge', () => {
  const db = openDatabase(':memory:');
  const e = createEntry(db, 'u', { title: 'Keep me', tags: ['t'] });
  const other = createEntry(db, 'u', { title: 'Delete me' });

  assert.equal(deleteEntry(db, 'u', other.id), true);
  assert.equal(deleteEntry(db, 'u', other.id), false, 'second delete is a no-op');
  assert.equal(getEntry(db, 'u', other.id), null);
  assert.equal(listEntries(db, 'u', {}).total, 1);
  assert.deepEqual(listTags(db, 'u'), ['t']);
  assert.equal(stats(db, 'u').trashed, 1);

  const trash = listTrash(db, 'u', {});
  assert.equal(trash.total, 1);
  assert.equal(trash.items[0].id, other.id);
  assert.ok(trash.items[0].deletedAt);

  // Restore
  const restored = restoreEntry(db, 'u', other.id);
  assert.ok(restored);
  assert.equal(restored.deletedAt, null);
  assert.equal(listEntries(db, 'u', {}).total, 2);

  // Purge only works on trashed entries
  assert.equal(purgeEntry(db, 'u', e.id), false);
  deleteEntry(db, 'u', other.id);
  assert.equal(purgeEntry(db, 'u', other.id), true);
  assert.equal(listTrash(db, 'u', {}).total, 0);

  // Empty trash
  deleteEntry(db, 'u', e.id);
  assert.equal(emptyTrash(db, 'u'), 1);
  assert.equal(stats(db, 'u').total, 0);
});

test('optimistic concurrency detects stale updates', () => {
  const db = openDatabase(':memory:');
  const e = createEntry(db, 'u', { title: 'v1' });
  const first = updateEntry(db, 'u', e.id, { title: 'v2', expectedUpdatedAt: e.updatedAt });
  assert.equal(first.status, 'ok');
  if (first.status !== 'ok') return;
  const stale = updateEntry(db, 'u', e.id, { title: 'stale', expectedUpdatedAt: e.updatedAt });
  assert.equal(stale.status, 'conflict');
  if (stale.status === 'conflict') assert.equal(stale.entry.title, 'v2');
});

test('stats include streak and activity', () => {
  const db = openDatabase(':memory:');
  const today = new Date();
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  createEntry(db, 'u', { title: 'today', entryDate: fmt(today) });
  createEntry(db, 'u', { title: 'yesterday', entryDate: fmt(yesterday) });
  const s = stats(db, 'u');
  assert.equal(s.total, 2);
  assert.equal(s.streak, 2);
  assert.equal(s.activity.length, 365);
  assert.equal(s.activity[s.activity.length - 1].count, 1);
});

test('export and import round-trip (with folders)', () => {
  const db = openDatabase(':memory:');
  const journal = createFolder(db, 'u', { name: 'Journal' });
  assert.ok(!('error' in journal));
  const sub = createFolder(db, 'u', { name: '2026', parentId: journal.id });
  assert.ok(!('error' in sub));
  createEntry(db, 'u', { title: 'A', content: 'first', tags: ['x'], mood: 'happy', entryDate: '2026-01-02', folderId: sub.id });
  const exported = exportEntries(db, 'u');
  assert.equal(exported.length, 1);
  assert.equal(exported[0].folderId, sub.id);
  const exportedFolders = exportFolders(db, 'u');
  assert.equal(exportedFolders.length, 2);

  const imported = importEntries(db, 'u2', exported, exportedFolders);
  assert.equal(imported, 1);
  const list = listEntries(db, 'u2', {});
  assert.equal(list.total, 1);
  assert.equal(list.items[0].title, 'A');
  assert.equal(list.items[0].entryDate, '2026-01-02');
  assert.deepEqual(list.items[0].tags, ['x']);
  const folders = listFolders(db, 'u2');
  assert.equal(folders.length, 2);
  const importedSub = folders.find((f) => f.name === '2026');
  assert.ok(importedSub);
  assert.equal(list.items[0].folderId, importedSub.id);
  assert.equal(folders.find((f) => f.id === importedSub.parentId)?.name, 'Journal');
});

test('folders: nested CRUD, counts, move, delete keeps entries', () => {
  const db = openDatabase(':memory:');
  const root = createFolder(db, 'u', { name: 'Journal' });
  assert.ok(!('error' in root));
  const child = createFolder(db, 'u', { name: 'Travel', parentId: root.id });
  assert.ok(!('error' in child));
  const other = createFolder(db, 'u', { name: 'Work' });
  assert.ok(!('error' in other));

  const e1 = createEntry(db, 'u', { title: 'Root entry', folderId: root.id });
  const e2 = createEntry(db, 'u', { title: 'Child entry', folderId: child.id });
  const e3 = createEntry(db, 'u', { title: 'Unfiled' });
  assert.equal(e1.folderId, root.id);
  assert.equal(e3.folderId, null);

  const folders = listFolders(db, 'u');
  const rootF = folders.find((f) => f.id === root.id)!;
  assert.equal(rootF.count, 1);
  assert.equal(rootF.totalCount, 2);

  // Parent folder view includes descendants by default; exact-only excludes them.
  assert.equal(listEntries(db, 'u', { folderId: root.id }).total, 2);
  assert.equal(listEntries(db, 'u', { folderId: root.id, includeSubfolders: false }).total, 1);
  assert.equal(listEntries(db, 'u', { folderId: null }).total, 1);
  assert.equal(listEntries(db, 'u', { folderId: other.id }).total, 0);

  // Moving an entry between folders
  const moved = updateEntry(db, 'u', e3.id, { folderId: child.id });
  assert.equal(moved.status, 'ok');
  assert.equal(listEntries(db, 'u', { folderId: child.id }).total, 2);

  // Invalid folder ids are ignored (entry becomes unfiled) and never cross users
  const foreign = createFolder(db, 'other-user', { name: 'Secret' });
  assert.ok(!('error' in foreign));
  const cross = createEntry(db, 'u', { title: 'x', folderId: foreign.id });
  assert.equal(cross.folderId, null);

  // Cycle / self-move rejected
  const cycle = updateFolder(db, 'u', root.id, { parentId: child.id });
  assert.ok('error' in cycle);
  const self = updateFolder(db, 'u', root.id, { parentId: root.id });
  assert.ok('error' in self);

  // Rename + move under another folder
  const renamed = updateFolder(db, 'u', child.id, { name: 'Trips', parentId: other.id });
  assert.ok(!('error' in renamed));
  assert.equal(renamed.name, 'Trips');
  assert.equal(renamed.parentId, other.id);

  // Deleting a folder moves its entries and subfolders to its parent; nothing is deleted.
  const grandchild = createFolder(db, 'u', { name: '2026', parentId: child.id });
  assert.ok(!('error' in grandchild));
  createEntry(db, 'u', { title: 'Deep', folderId: grandchild.id });
  assert.equal(deleteFolder(db, 'u', child.id), true);
  assert.equal(deleteFolder(db, 'u', child.id), false);
  assert.equal(getEntry(db, 'u', e2.id)?.folderId, other.id);
  assert.equal(listFolders(db, 'u').find((f) => f.id === grandchild.id)?.parentId, other.id);
  assert.equal(listEntries(db, 'u', {}).total, 5);
});

test('on this day returns previous years only', () => {
  const db = openDatabase(':memory:');
  createEntry(db, 'u', { title: 'Last year', entryDate: '2025-06-15' });
  createEntry(db, 'u', { title: 'Two years ago', entryDate: '2024-06-15' });
  createEntry(db, 'u', { title: 'This year', entryDate: '2026-06-15' });
  createEntry(db, 'u', { title: 'Other day', entryDate: '2025-06-16' });
  const items = onThisDay(db, 'u', new Date(2026, 5, 15));
  assert.deepEqual(items.map((e) => e.title), ['Last year', 'Two years ago']);
});

test('sorting orders entries', () => {
  const db = openDatabase(':memory:');
  const a = createEntry(db, 'u', { title: 'Bravo', entryDate: '2026-01-01' });
  const b = createEntry(db, 'u', { title: 'Alpha', entryDate: '2026-03-01' });
  assert.deepEqual(listEntries(db, 'u', { sort: 'title' }).items.map((e) => e.id), [b.id, a.id]);
  assert.deepEqual(listEntries(db, 'u', { sort: 'entryDate' }).items.map((e) => e.id), [b.id, a.id]);
});

test('migration upgrades a pre-versioned database and preserves rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'moxie-db-'));
  const file = join(dir, 'moxie.db');
  try {
    // Simulate the old schema (before entry_date / deleted_at / user_version)
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE entries (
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
    `);
    old.prepare(
      `INSERT INTO entries (user_id, title, content, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('u', 'Legacy', 'body', '[]', '2025-05-06T10:00:00.000Z', '2025-05-06T10:00:00.000Z');
    old.close();

    const db = openDatabase(file);
    const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    assert.equal(version, 3);
    const entry = getEntry(db, 'u', 1);
    assert.ok(entry);
    assert.equal(entry.title, 'Legacy');
    assert.equal(entry.entryDate, '2025-05-06');
    assert.equal(entry.deletedAt, null);
    // FTS index was rebuilt for the legacy row
    assert.equal(listEntries(db, 'u', { q: 'Legacy' }).total, 1);

    // Backup produces a readable database
    const backup = join(dir, 'backup.db');
    backupDatabase(db, backup);
    const copy = new DatabaseSync(backup);
    assert.equal((copy.prepare('SELECT COUNT(*) as n FROM entries').get() as { n: number }).n, 1);
    copy.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
