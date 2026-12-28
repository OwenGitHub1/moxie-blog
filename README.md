# Moxie

A private, open-source personal journal — for notes, diary entries, and quiet thoughts.

- **Landing**: a calm public introduction page
- **Auth**: sign-in via the shared [`login-service`](../login-service) (OAuth 2.0 + PKCE, headless BFF)
- **Journal**: private per-user entries with nested folders, mood, tags, pinning, entry date, sorting, search, and autosave
- **Folders**: nested folders (up to 5 levels) with counts, rename/delete (entries move up, never deleted), drag-and-drop entries into folders
- **On this day**: resurfaced entries from the same date in previous years
- **Editor**: distraction-free writing with live save status, Markdown preview, keyboard shortcuts, and offline draft recovery
- **Data ownership**: JSON / Markdown export, JSON import, soft-delete trash with restore
- **Insights**: writing streak, monthly count, and a compact activity heatmap
- **i18n**: 13 languages (en, zh-CN, zh-TW, es, fr, de, pt, ru, ar, vi, id, ja, ko)
- **Themes**: light / dark / system

> Fully open source. No secrets are committed — all credentials come from environment variables.

## Architecture

```mermaid
flowchart LR
  U[You] --> W[Cloudflare Worker\nAstro SSR + BFF /api]
  W -->|PKCE + headless auth| L[login-service\nauth.owenonline.uk]
  L -->|code / token| W
  W -->|Bearer access token| API[VPS · Hono API]
  API -->|JWKS verify| L
  API --> DB[(SQLite\n/data/moxie.db)]
```

## Project layout

```
apps/
  api/   Hono + node:sqlite (entries, per-user isolation, JWKS auth)
  web/   Astro SSR (landing, auth, journal, editor) — Cloudflare Worker
deploy/  Caddyfile sample
docker-compose.yml
```

## Local development

Requirements: Node.js 24+, pnpm 10+, a running [login-service](../login-service).

### 1. Start login-service

See `../login-service/README.md`. Register this app and create a client secret:

```bash
curl -X POST http://localhost:8787/admin/apps \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "client_id": "moxie-blog",
    "name": "Moxie",
    "redirect_uris": [
      "http://localhost:4321/auth/callback",
      "http://127.0.0.1:4321/auth/callback"
    ]
  }'

curl -X POST http://localhost:8787/admin/apps/moxie-blog/secret \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

Copy the returned `client_secret` into `apps/web/.env` as `AUTH_CLIENT_SECRET`.

### 2. Configure env

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
cp apps/web/.dev.vars.example apps/web/.dev.vars
# fill AUTH_CLIENT_SECRET (server-side only) and adjust local origins if needed
```

### 3. Run

```bash
pnpm install
pnpm dev
```

Tests: `pnpm test` (API content/API tests + web markdown/auth helper tests), type checks: `pnpm check`.

- Web: http://localhost:4321
- API: http://127.0.0.1:8788

## Environment variables

### Web (`apps/web`)

Runtime (Worker vars / `.dev.vars` for local `wrangler dev`):

| Variable | Description |
| --- | --- |
| `AUTH_ISSUER` | login-service origin, e.g. `https://auth.owenonline.uk` |
| `AUTH_CLIENT_ID` | OAuth client id (`moxie-blog`) |
| `AUTH_CLIENT_SECRET` | **Secret** from `POST /admin/apps/moxie-blog/secret` (server-only; `wrangler secret put`) |
| `AUTH_REDIRECT_URI` | Optional; defaults to `<origin>/auth/callback` |
| `API_ORIGIN` | Moxie API origin, e.g. `http://127.0.0.1:8788` |
| `AUTH_JWKS_URL` | Optional; defaults to `${AUTH_ISSUER}/.well-known/jwks.json` |

Build-time:

| Variable | Description |
| --- | --- |
| `PUBLIC_API_URL` | Public API base for absolute asset/links when needed |
| `SITE_URL` | Canonical site URL |

### API (`apps/api/.env`)

| Variable | Description |
| --- | --- |
| `PORT` | Listen port (default `8788`) |
| `DB_PATH` | SQLite path (default `./data/moxie.db`) |
| `AUTH_ISSUER` | login-service origin (must match web) |
| `AUTH_CLIENT_ID` | `moxie-blog` |
| `AUTH_JWKS_URL` | Optional JWKS override |
| `CORS_ORIGINS` | Optional comma-separated origins (empty when proxied same-origin) |
| `RATE_LIMIT_PER_MIN` | Optional per-user request limit per minute (default `600`, `0` disables) |

## API overview

All `/api/*` routes (except `/api/health`) require a Bearer access token from login-service.

| Method & path | Purpose |
| --- | --- |
| `GET /api/entries?q=&tag=&pinned=1&folder=<id\|none>&sort=updated\|created\|entryDate\|title&limit=&offset=` | List/search active entries (paginated, max 100/page; folder view includes subfolders unless `subfolders=0`) |
| `GET /api/folders` / `POST /api/folders` / `PATCH /api/folders/:id` / `DELETE /api/folders/:id` | Nested folders with entry counts; deleting moves children/entries to the parent |
| `GET /api/memories` | "On this day": entries from the same month-day in previous years |
| `POST /api/entries` | Create an entry |
| `GET /api/entries/:id` | Fetch one entry |
| `PATCH /api/entries/:id` | Update an entry (optional `expectedUpdatedAt` → `409` on conflict) |
| `DELETE /api/entries/:id` | Move entry to trash (soft delete) |
| `GET /api/trash` | List trashed entries |
| `POST /api/entries/:id/restore` | Restore from trash |
| `DELETE /api/trash/:id` / `DELETE /api/trash` | Permanently delete one / empty trash |
| `GET /api/export?format=json\|md` | Download all active entries |
| `POST /api/import` | Import entries from a JSON export |
| `GET /api/tags`, `GET /api/stats` | Tags and stats (total, pinned, thisMonth, trashed, streak, 365-day activity) |

Search uses SQLite FTS5 (trigram tokenizer) for queries ≥ 3 characters and falls back to `LIKE` for shorter/CJK queries. Schema changes are applied automatically via `PRAGMA user_version` migrations on startup.

## Backup

The SQLite database lives on the VPS under `./data/moxie.db` (WAL mode). Take an online-safe backup with:

```bash
node scripts/backup-db.mjs ./data/moxie.db ./backups 14   # keeps the newest 14
# or: pnpm backup
```

Schedule it with cron, e.g. `0 3 * * * cd /path/to/moxie-blog && node scripts/backup-db.mjs`. Restoring is just stopping the API and copying the backup file over `./data/moxie.db` (remove stale `-wal`/`-shm` files first). Users can also export their own data from the journal sidebar (JSON / Markdown) and re-import the JSON export.

## Security notes

- No passwords, tokens, or client secrets are stored in this repo. `.env` / `.dev.vars` are gitignored.
- `AUTH_CLIENT_SECRET` is a Worker secret (server-side). Never expose it as `PUBLIC_*` / `VITE_*`.
- Journal data is private: every API query is scoped to the authenticated `userID`.
- The Worker adds a Content-Security-Policy and standard security headers to every response; the `/api` proxy rejects cross-origin write requests.
- The API applies a per-user rate limit (`RATE_LIMIT_PER_MIN`) and returns `429` with `Retry-After` when exceeded.
- Entries are stored in plaintext SQLite on the VPS. Privacy here means per-account isolation and no third-party access — not end-to-end encryption at rest.
- Admin/ops surfaces are not exposed publicly; the API only serves the owning user.

## Deploy

### API (VPS · Docker / Kiri)

```bash
cp apps/api/.env.example apps/api/.env
# set AUTH_ISSUER / AUTH_CLIENT_ID (AUTH_JWKS_URL optional; empty = derive from issuer)
docker compose up -d --build        # or: kiri compose up -d --build
curl http://127.0.0.1:8796/api/health
```

### Web (Cloudflare Worker)

```bash
cd apps/web
pnpm build
npx wrangler deploy                 # uses wrangler.jsonc (custom domain + assets binding)
npx wrangler secret put AUTH_CLIENT_SECRET
```

`apps/web/public/.assetsignore` excludes `_worker.js` from the static asset upload.
`AUTH_CLIENT_SECRET` is a server-side Worker secret; never put it in `vars` or a `PUBLIC_*` variable.

### login-service

1. Register the app with `POST /admin/apps` (`client_id: "moxie-blog"`, `redirect_uris` including `<origin>/auth/callback`).
2. Create the client secret with `POST /admin/apps/moxie-blog/secret` and store it as the Worker secret above (headless API access requires a secret).
3. Add a gateway route: `path_prefix: "/moxie-api"`, `upstream: "http://127.0.0.1:8796/"`, `strip_prefix: true`, `auth: "none"` — the API validates Bearer JWTs itself via JWKS.
4. Add the site host to `TURNSTILE_ALLOWED_HOSTS` in login-service `.env`, and make sure the Turnstile widget authorizes the host (adding the root domain covers its subdomains). The BFF forwards Turnstile tokens with the matching `action` (`login`, `register`, `forgot`, `reset`) and `cdata` = client id.

## License

MIT — see [LICENSE](./LICENSE).
