// Emit the cf CLI Build Output Specification tree (.cloudflare/output/v1/…)
// so `cf deploy --prebuilt` can upload the Astro Cloudflare Worker directly:
//   - bundle/: the multi-module worker from dist/_worker.js (index.js + chunks)
//   - assets/: static files from dist/, excluding the worker bundle itself
// Keep worker.config.json env bindings in sync with cloudflare.config.ts.
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const WORKER_SRC = join(DIST, '_worker.js');
const OUT = join(ROOT, '.cloudflare/output/v1');
const WORKER = join(OUT, 'workers/default');
const BUNDLE = join(WORKER, 'bundle');
const ASSETS = join(WORKER, 'assets');

async function listFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full)));
    else out.push(full);
  }
  return out;
}

const workerFiles = await listFiles(WORKER_SRC);
const modules = {};
for (const file of workerFiles) {
  const rel = relative(WORKER_SRC, file).split(sep).join('/');
  const type = rel.endsWith('.js') || rel.endsWith('.mjs') ? 'esm' : rel.endsWith('.json') ? 'json' : 'text';
  modules[rel] = { type };
}

await rm(OUT, { recursive: true, force: true });
await mkdir(BUNDLE, { recursive: true });
await writeFile(
  join(OUT, 'config.json'),
  JSON.stringify({ buildContext: { isPreview: false } }, null, 2),
);
await writeFile(
  join(WORKER, 'worker.config.json'),
  JSON.stringify(
    {
      name: 'moxie-blog',
      compatibilityDate: '2026-11-01',
      compatibilityFlags: ['nodejs_compat'],
      workersDev: false,
      previewUrls: false,
      observability: { enabled: true },
      assets: { notFoundHandling: '404-page', runWorkerFirst: ['/*'] },
      env: {
        AUTH_ISSUER: { type: 'text', value: 'https://auth.owenonline.uk' },
        AUTH_CLIENT_ID: { type: 'text', value: 'moxie-blog' },
        API_ORIGIN: { type: 'text', value: 'https://auth.owenonline.uk/moxie-api' },
        AUTH_CLIENT_SECRET: { type: 'secret' },
        ASSETS: { type: 'assets' },
      },
      manifest: {
        type: 'complete',
        mainModule: 'index.js',
        modules,
      },
    },
    null,
    2,
  ),
);

for (const file of workerFiles) {
  const rel = relative(WORKER_SRC, file);
  await mkdir(dirname(join(BUNDLE, rel)), { recursive: true });
  await cp(file, join(BUNDLE, rel));
}

// Static assets: everything in dist/ except the worker bundle and route manifest.
const SKIP = new Set(['_worker.js', '_routes.json', '.assetsignore']);
for (const entry of await readdir(DIST, { withFileTypes: true })) {
  if (SKIP.has(entry.name)) continue;
  await cp(join(DIST, entry.name), join(ASSETS, entry.name), { recursive: true });
}

console.log(`postbuild: wrote cf build output tree (${Object.keys(modules).length} worker modules)`);
