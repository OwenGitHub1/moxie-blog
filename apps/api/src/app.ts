import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { Config } from './config.js';
import type { DB } from './db.js';
import { createAuth, type AuthEnv } from './auth.js';
import { createEntry, deleteEntry, getEntry, listEntries, listTags, stats, updateEntry } from './content.js';
import { entryInputSchema, entryPatchSchema } from './validate.js';

export interface AppDeps {
  db: DB;
  config: Config;
}

export function createApp({ db, config }: AppDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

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

  api.get('/me', (c) => {
    const u = c.get('user');
    return c.json({ user: { id: u.userID, username: u.username, name: u.name, email: u.email, picture: u.picture } });
  });

  api.get('/stats', (c) => c.json(stats(db, c.get('user').userID)));

  api.get('/tags', (c) => c.json({ items: listTags(db, c.get('user').userID) }));

  api.get('/entries', (c) => {
    const limit = Number(c.req.query('limit') ?? 50);
    const offset = Number(c.req.query('offset') ?? 0);
    const q = c.req.query('q') ?? '';
    const tag = c.req.query('tag') ?? '';
    const result = listEntries(db, c.get('user').userID, { q, tag, limit, offset });
    return c.json(result);
  });

  api.get('/entries/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Invalid id' });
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
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Invalid id' });
    const patch = await readJson(c, entryPatchSchema);
    const entry = updateEntry(db, c.get('user').userID, id, patch);
    if (!entry) throw new HTTPException(404, { message: 'Entry not found' });
    return c.json(entry);
  });

  api.delete('/entries/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) throw new HTTPException(400, { message: 'Invalid id' });
    if (!deleteEntry(db, c.get('user').userID, id)) throw new HTTPException(404, { message: 'Entry not found' });
    return c.json({ ok: true });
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
