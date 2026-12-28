#!/usr/bin/env node
/**
 * Online-safe SQLite backup for Moxie.
 *
 * Usage:
 *   node scripts/backup-db.mjs [source.db] [dest-dir] [keep]
 *
 * Defaults: ./data/moxie.db  ./backups  keep=14
 * Uses `VACUUM INTO`, which is safe while the API is running in WAL mode.
 * Requires Node.js 24+ (node:sqlite).
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const source = resolve(process.argv[2] ?? './data/moxie.db');
const destDir = resolve(process.argv[3] ?? './backups');
const keep = Number(process.argv[4] ?? 14);

if (!existsSync(source)) {
  console.error(`[backup] source database not found: ${source}`);
  process.exit(1);
}
mkdirSync(destDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dest = join(destDir, `moxie-${stamp}.db`);
const db = new DatabaseSync(source, { readOnly: true });
try {
  db.prepare('VACUUM INTO ?').run(dest);
} finally {
  db.close();
}
console.log(`[backup] wrote ${dest}`);

// Rotate old backups
const backups = readdirSync(destDir)
  .filter((f) => /^moxie-.*\.db$/.test(f))
  .map((f) => ({ f, t: statSync(join(destDir, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t);
for (const old of backups.slice(keep)) {
  rmSync(join(destDir, old.f), { force: true });
  console.log(`[backup] removed old ${old.f}`);
}
