# Moxie

A private, open-source personal journal — for notes, diary entries, and quiet thoughts.

- **Landing**: a calm public introduction page
- **Auth**: sign-in via the shared [`login-service`](../login-service) (OAuth 2.0 + PKCE, headless BFF)
- **Journal**: private per-user entries with mood, tags, pinning, search, and autosave
- **Editor**: distraction-free writing with live save status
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

## Security notes

- No passwords, tokens, or client secrets are stored in this repo. `.env` / `.dev.vars` are gitignored.
- `AUTH_CLIENT_SECRET` is a Worker secret (server-side). Never expose it as `PUBLIC_*` / `VITE_*`.
- Journal data is private: every API query is scoped to the authenticated `userID`.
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
