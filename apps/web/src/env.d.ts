/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

declare const __PUBLIC_API_URL__: string;

// Runtime bindings (vars/secrets) are read via `Astro.locals.runtime.env`
// in src/server/auth.ts; no direct `cloudflare:workers` import is needed.
