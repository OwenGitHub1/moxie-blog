import { existsSync, mkdirSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

if (existsSync('.env')) loadEnvFile('.env');

const config = loadConfig();

if (!config.authIssuer || !config.authClientId) {
  console.warn('[api] AUTH_ISSUER / AUTH_CLIENT_ID not set — all authenticated endpoints will return 503');
}

mkdirSync(config.dbPath === ':memory:' ? '.' : config.dbPath.replace(/\/[^/]+$/, '') || '.', { recursive: true });
const db = openDatabase(config.dbPath);
const app = createApp({ db, config });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`[api] listening on http://127.0.0.1:${info.port}`);
});

function shutdown(signal: string): void {
  console.log(`[api] ${signal} received, shutting down`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
