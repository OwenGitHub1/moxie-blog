import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';

// Build an app with a fake auth middleware by mounting routes manually.
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { createEntry, deleteEntry, getEntry, listEntries, listTags, stats, updateEntry } from '../src/content.js';
import { entryInputSchema, entryPatchSchema } from '../src/validate.js';

function makeApp() {
  const db = openDatabase(':memory:');
  const app = new Hono<{ Variables: { user: { userID: string } } }>();
  app.use('*', async (c, next) => { c.set('user', { userID: 'user-1' } as any); await next(); });
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    return c.json({ error: 'err' }, 500);
  });
  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('/api/entries', (c) => c.json(listEntries(db, c.get('user').userID, { q: c.req.query('q') ?? '', tag: c.req.query('tag') ?? '' })));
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
    const entry = updateEntry(db, c.get('user').userID, Number(c.req.param('id')), body);
    if (!entry) return c.json({ error: 'not found' }, 404);
    return c.json(entry);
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
  const created = await app.request('/api/entries', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Hello', content: 'World', mood: 'calm', tags: ['life'] }) });
  assert.equal(created.status, 201);
  const entry = await created.json() as any;
  assert.equal(entry.title, 'Hello');
  assert.equal(entry.mood, 'calm');
  assert.deepEqual(entry.tags, ['life']);

  const list = await app.request('/api/entries');
  const data = await list.json() as any;
  assert.equal(data.total, 1);
  assert.equal(data.items[0].id, entry.id);

  const patched = await app.request(`/api/entries/${entry.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Hi', pinned: true }) });
  assert.equal(patched.status, 200);
  const updated = await patched.json() as any;
  assert.equal(updated.title, 'Hi');
  assert.equal(updated.pinned, true);

  const tags = await (await app.request('/api/tags')).json() as any;
  assert.deepEqual(tags.items, ['life']);

  const del = await app.request(`/api/entries/${entry.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const list2 = await (await app.request('/api/entries')).json() as any;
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
