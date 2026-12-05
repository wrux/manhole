#!/usr/bin/env node
/**
 * One-off migration step: `emdash seed` stamps every entry with the time it
 * was seeded. This restores the original Sanity `_createdAt`/`_updatedAt`
 * (written to seed/content-dates.json by sanity-to-seed.mjs) so ordering
 * and structured-data dates match the old site.
 *
 * Usage: node scripts/restore-dates.mjs [path/to/data.db]
 */
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.argv[2] ?? './data.db';
const dates = JSON.parse(
  await readFile(new URL('../seed/content-dates.json', import.meta.url), 'utf8'),
);
const db = new DatabaseSync(dbPath);
const iso = (value) => new Date(value).toISOString();

let updated = 0;
db.exec('BEGIN');
try {
  for (const [collection, entries] of Object.entries(dates)) {
    const stmt = db.prepare(
      `UPDATE "ec_${collection}"
         SET created_at = ?, updated_at = ?, published_at = ?
       WHERE slug = ? AND deleted_at IS NULL`,
    );
    for (const [slug, { createdAt, updatedAt }] of Object.entries(entries)) {
      updated += Number(stmt.run(iso(createdAt), iso(updatedAt), iso(createdAt), slug).changes);
    }
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

console.log(`Restored original dates on ${updated} entries in ${dbPath}.`);
