#!/usr/bin/env node
/**
 * Fills in LQIP placeholders (blurhash + dominant colour) for media that has
 * none, e.g. media brought in by a seed or site import rather than uploaded
 * through the admin, which computes them itself.
 *
 * Matches EmDash's own generator (emdash/src/media/placeholder.ts): a 4x3
 * blurhash from the image scaled to 32px wide, and the image's average colour
 * as rgb(r,g,b). Writes them to the media rows and to the image snapshots on
 * posts (`main_image`), which is what pages render from.
 *
 * Usage:
 *   node scripts/backfill-placeholders.mjs                 # local D1, photos from http://manhole.localhost
 *   node scripts/backfill-placeholders.mjs --remote --base https://manhole.gallery
 * Then rebuild (`npm run build:local` / `npm run deploy`).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode } from 'blurhash';
import sharp from 'sharp';

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const baseIndex = args.indexOf('--base');
const base = baseIndex >= 0 ? args[baseIndex + 1] : 'http://manhole.localhost';
const target = remote ? '--remote' : '--local';

function d1(sqlOrFile, isFile = false) {
  const out = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'DB', target, '--json', ...(remote ? ['--yes'] : []), isFile ? '--file' : '--command', sqlOrFile],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  return JSON.parse(out)[0].results;
}

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

const media = d1(
  "SELECT id, storage_key, mime_type FROM media WHERE blurhash IS NULL AND mime_type IN ('image/jpeg', 'image/png')",
);
console.log(`${media.length} images without a placeholder (${remote ? 'production' : 'local'} database).`);

const statements = [];
for (const { id, storage_key: key } of media) {
  const response = await fetch(`${base}/_emdash/api/media/file/${key}`);
  if (!response.ok) {
    console.warn(`  skip ${key}: ${response.status}`);
    continue;
  }
  const image = sharp(Buffer.from(await response.arrayBuffer()));
  const { channels } = await image.stats();
  const dominantColor = `rgb(${channels
    .slice(0, 3)
    .map((c) => Math.round(c.mean))
    .join(',')})`;
  const { data, info } = await image
    .clone()
    .resize({ width: 32 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const blurhash = encode(new Uint8ClampedArray(data), info.width, info.height, 4, 3);

  statements.push(
    `UPDATE media SET blurhash = ${quote(blurhash)}, dominant_color = ${quote(dominantColor)} WHERE id = ${quote(id)};`,
    `UPDATE ec_posts SET main_image = json_set(main_image, '$.blurhash', ${quote(blurhash)}, '$.dominantColor', ${quote(dominantColor)}) WHERE json_extract(main_image, '$.id') = ${quote(id)};`,
  );
  console.log(`  ${key}  ${dominantColor}  ${blurhash}`);
}

if (statements.length) {
  const file = join(mkdtempSync(join(tmpdir(), 'placeholders-')), 'backfill.sql');
  writeFileSync(file, statements.join('\n'));
  d1(file, true);
  console.log(`Updated ${statements.length / 2} images. Rebuild to use them.`);
}
