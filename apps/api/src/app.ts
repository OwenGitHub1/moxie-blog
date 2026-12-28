import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import type { Config } from './config.js';
import type { DB } from './db.js';
import { createAuth, type AuthEnv } from './auth.js';
import {
  createEntry,
  createFolder,
  deleteEntry,
  deleteFolder,
  emptyTrash,
  exportEntries,
  exportFolders,
  getEntry,
  importEntries,
  listEntries,
  listFolders,
  listTags,
  listTrash,
  onThisDay,
  parseSort,
  purgeEntry,
  restoreEntry,
  stats,
  updateEntry,
  updateFolder,
} from './content.js';
import { entryInputSchema, entryPatchSchema, folderInputSchema, folderPatchSchema, importPayloadSchema } from './validate.js';

export interface AppDeps {
  db: DB;
  config: Config;
}

export function parseListInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

export function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Invalid id' });
  return id;
}

/** Simple fixed-window in-memory rate limiter, keyed per authenticated user. */
function createRateLimiter(limitPerMinute: number): MiddlewareHandler<AuthEnv> {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return async (c, next) => {
    if (limitPerMinute <= 0) return next();
    const key = c.get('user').userID;
    const now = Date.now();
    let bucket = hits.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + 60_000 };
      hits.set(key, bucket);
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      }
    }
    bucket.count++;
    if (bucket.count > limitPerMinute) {
      c.header('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
      return c.json({ error: 'Too many requests, please slow down' }, 429);
    }
    await next();
  };
}

function exportMarkdown(entries: ReturnType<typeof exportEntries>): string {
  return entries
    .map((e) => {
      const fm = [
        '---',
        `title: ${JSON.stringify(e.title)}`,
        `date: ${e.entryDate}`,
        `mood: ${e.mood ?? ''}`,
        `tags: [${e.tags.map((t) => JSON.stringify(t)).join(', ')}]`,
        `pinned: ${e.pinned}`,
        `created: ${e.createdAt}`,
        `updated: ${e.updatedAt}`,
        '---',
        '',
        e.content,
      ].join('\n');
      return fm;
    })
    .join('\n\n');
}

export function createApp({ db, config }: AppDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header('Cache-Control', 'no-store');
  });

  app.use(
    '*',
    cors({
      origin: (origin) => (config.corsOrigins.includes(origin) ? origin : undefined),
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type'],
      maxAge: 86_400,
    }),
  );

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      return c.json({ error: error.message }, error.status);
    }
    console.error('[api] unhandled error', error);
    return c.json({ error: 'Internal server error' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  app.get('/api/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));

  const auth = createAuth(config);
  const api = new Hono<AuthEnv>();
  api.use('*', auth.middleware);
  api.use('*', createRateLimiter(config.rateLimitPerMinute));

  api.get('/me', (c) => {
    const u = c.get('user');
    return c.json({ user: { id: u.userID, username: u.username, name: u.name, email: u.email, picture: u.picture } });
  });

  api.get('/stats', (c) => c.json(stats(db, c.get('user').userID)));

  api.get('/tags', (c) => c.json({ items: listTags(db, c.get('user').userID) }));

  api.get('/entries', (c) => {
    const limit = parseListInt(c.req.query('limit'), 50, 1, 100);
    const offset = parseListInt(c.req.query('offset'), 0, 0, 1_000_000);
    const q = c.req.query('q') ?? '';
    const tag = c.req.query('tag') ?? '';
    const pinned = c.req.query('pinned') === '1' || c.req.query('pinned') === 'true';
    const sort = parseSort(c.req.query('sort'));
    const folderParam = c.req.query('folder');
    let folderId: number | null | undefined;
    if (folderParam === 'none') folderId = null;
    else if (folderParam !== undefined && folderParam !== '') {
      const parsed = Number(folderParam);
      if (!Number.isInteger(parsed) || parsed <= 0) throw new HTTPException(400, { message: 'Invalid folder' });
      folderId = parsed;
    }
    const includeSubfolders = c.req.query('subfolders') !== '0';
    const result = listEntries(db, c.get('user').userID, {
      q,
      tag,
      pinned,
      sort,
      folderId,
      includeSubfolders,
      limit,
      offset,
    });
    return c.json(result);
  });

  api.get('/folders', (c) => c.json({ items: listFolders(db, c.get('user').userID) }));

  api.post('/folders', async (c) => {
    const input = await readJson(c, folderInputSchema);
    const folder = createFolder(db, c.get('user').userID, input);
    if ('error' in folder) throw new HTTPException(400, { message: folder.error });
    return c.json(folder, 201);
  });

  api.patch('/folders/:id', async (c) => {
    const id = parseId(c.req.param('id'));
    const patch = await readJson(c, folderPatchSchema);
    const folder = updateFolder(db, c.get('user').userID, id, patch);
    if ('error' in folder) throw new HTTPException(folder.status as 400 | 404, { message: folder.error });
    return c.json(folder);
  });

  api.delete('/folders/:id', (c) => {
    const id = parseId(c.req.param('id'));
    if (!deleteFolder(db, c.get('user').userID, id)) throw new HTTPException(404, { message: 'Folder not found' });
    return c.json({ ok: true });
  });

  api.get('/memories', (c) => {
    const items = onThisDay(db, c.get('user').userID);
    return c.json({ items, total: items.length, date: new Date().toISOString().slice(5, 10) });
  });

  api.get('/trash', (c) => {
    const limit = parseListInt(c.req.query('limit'), 50, 1, 100);
    const offset = parseListInt(c.req.query('offset'), 0, 0, 1_000_000);
    return c.json(listTrash(db, c.get('user').userID, { limit, offset }));
  });

  api.delete('/trash', (c) => {
    const deleted = emptyTrash(db, c.get('user').userID);
    return c.json({ ok: true, deleted });
  });

  api.delete('/trash/:id', (c) => {
    const id = parseId(c.req.param('id'));
    if (!purgeEntry(db, c.get('user').userID, id)) throw new HTTPException(404, { message: 'Entry not found' });
    return c.json({ ok: true });
  });

  api.get('/entries/:id', (c) => {
    const id = parseId(c.req.param('id'));
    const entry = getEntry(db, c.get('user').userID, id);
    if (!entry) throw new HTTPException(404, { message: 'Entry not found' });
    return c.json(entry);
  });

  api.post('/entries', async (c) => {
    const input = await readJson(c, entryInputSchema);
    const entry = createEntry(db, c.get('user').userID, input);
    return c.json(entry, 201);
  });

  api.patch('/entries/:id', async (c) => {
    const id = parseId(c.req.param('id'));
    const patch = await readJson(c, entryPatchSchema);
    const result = updateEntry(db, c.get('user').userID, id, patch);
    if (result.status === 'not_found') throw new HTTPException(404, { message: 'Entry not found' });
    if (result.status === 'conflict') {
      return c.json({ error: 'conflict', message: 'Entry was modified elsewhere', entry: result.entry }, 409);
    }
    return c.json(result.entry);
  });

  api.delete('/entries/:id', (c) => {
    const id = parseId(c.req.param('id'));
    if (!deleteEntry(db, c.get('user').userID, id)) throw new HTTPException(404, { message: 'Entry not found' });
    return c.json({ ok: true });
  });

  api.post('/entries/:id/restore', (c) => {
    const id = parseId(c.req.param('id'));
    const entry = restoreEntry(db, c.get('user').userID, id);
    if (!entry) throw new HTTPException(404, { message: 'Entry not found' });
    return c.json(entry);
  });

  api.get('/export', (c) => {
    const format = c.req.query('format') === 'md' || c.req.query('format') === 'markdown' ? 'md' : 'json';
    const entries = exportEntries(db, c.get('user').userID);
    const date = new Date().toISOString().slice(0, 10);
    if (format === 'md') {
      c.header('Content-Type', 'text/markdown; charset=utf-8');
      c.header('Content-Disposition', `attachment; filename="moxie-export-${date}.md"`);
      return c.body(exportMarkdown(entries));
    }
    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="moxie-export-${date}.json"`);
    return c.body(
      JSON.stringify(
        {
          app: 'moxie',
          version: 2,
          exportedAt: new Date().toISOString(),
          folders: exportFolders(db, c.get('user').userID),
          entries: entries.map((e) => ({
            title: e.title,
            content: e.content,
            mood: e.mood,
            tags: e.tags,
            pinned: e.pinned,
            entryDate: e.entryDate,
            folderId: e.folderId,
            createdAt: e.createdAt,
            updatedAt: e.updatedAt,
          })),
        },
        null,
        2,
      ),
    );
  });

  api.post('/import', async (c) => {
    const payload = await readJson(c, importPayloadSchema);
    const imported = importEntries(db, c.get('user').userID, payload.entries, payload.folders ?? []);
    return c.json({ ok: true, imported });
  });

  app.route('/api', api);
  return app;
}

async function readJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'Request body must be valid JSON' });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HTTPException(400, { message: parsed.error.issues[0]?.message ?? 'Invalid input' });
  }
  return parsed.data;
}
