import { bindings, defineConfig } from "cf/config";

/**
 * Deployment config for the `cf` CLI (Build Output Specification).
 * `pnpm build` runs scripts/postbuild.mjs, which emits `.cloudflare/output/v1/`.
 * Keep the env bindings here in sync with scripts/postbuild.mjs.
 */
export default defineConfig({
  worker: {
    name: "moxie-blog",
    compatibilityDate: "2026-11-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "./dist/_worker.js/index.js",
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true },
    assets: {
      notFoundHandling: "404-page",
      runWorkerFirst: ["/*"],
    },
    domains: ["moxie.owenonline.uk"],
    env: {
      AUTH_ISSUER: bindings.text("https://auth.owenonline.uk"),
      AUTH_CLIENT_ID: bindings.text("moxie-blog"),
      API_ORIGIN: bindings.text("https://auth.owenonline.uk/moxie-api"),
      AUTH_CLIENT_SECRET: bindings.secret(),
      ASSETS: bindings.assets(),
    },
  },
});
