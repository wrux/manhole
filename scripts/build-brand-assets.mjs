#!/usr/bin/env node
/**
 * Build derived brand assets from the traced SVGs in src/assets/brand:
 *
 * - the seigaiha (fan) pattern tiles, generated geometrically so they repeat
 *   seamlessly (bold for print, subtle for page backgrounds);
 * - favicons, app icons and tiles from the mascot mark;
 * - the Open Graph image.
 *
 * Run after scripts/trace-brand.mjs. Usage: node scripts/build-brand-assets.mjs
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const INK = '#1F2933';
const CREAM = '#F8F4E9';
const SLATE = '#7FA7BC';

const src = (file) => new URL(`../src/assets/brand/${file}`, import.meta.url);
const pub = (file) => new URL(`../public/${file}`, import.meta.url);

/* ------------------------------------------------------------------ pattern */

/**
 * One fan: an occluding disc, a solid outer band and three rings of cells cut
 * by radial gaps. R = 100.
 */
function fan(ink, paper) {
  const rays = (from, to, step, offset = 0) => {
    const d = [];
    for (let a = offset; a < 360; a += step) {
      const rad = (a * Math.PI) / 180;
      const p = (r) => `${(Math.cos(rad) * r).toFixed(2)} ${(Math.sin(rad) * r).toFixed(2)}`;
      d.push(`M${p(from)}L${p(to)}`);
    }
    return d.join('');
  };
  return `<symbol id="fan" overflow="visible">
    <circle r="100" fill="${paper}"/>
    <circle r="92" fill="none" stroke="${ink}" stroke-width="12"/>
    <circle r="70" fill="none" stroke="${ink}" stroke-width="16"/>
    <circle r="46" fill="none" stroke="${ink}" stroke-width="16"/>
    <circle r="20" fill="${ink}"/>
    <path d="${rays(60, 80, 18, 9)}${rays(36, 56, 30, 0)}" stroke="${paper}" stroke-width="7"/>
  </symbol>`;
}

/** Seamless tile: fans on a 200 × 100 lattice, later rows overlapping earlier ones. */
function seigaiha({ ink, paper, scale = 1 }) {
  const centres = [];
  for (let m = -1; m <= 2; m++) {
    for (let k = -1; k <= 2; k++) {
      centres.push([k * 200, m * 100]);
      centres.push([k * 200 + 100, m * 100 + 50]);
    }
  }
  centres.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const uses = centres.map(([x, y]) => `<use href="#fan" x="${x}" y="${y}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="${200 * scale}" height="${100 * scale}">
  <defs>${fan(ink, paper)}</defs>
  <rect width="200" height="100" fill="${paper}"/>
  ${uses}
</svg>
`;
}

/* ------------------------------------------------------------------ rasters */

async function flatten(file, { color = INK, plate = CREAM } = {}) {
  const svg = await readFile(file, 'utf8');
  return Buffer.from(
    svg.replaceAll('currentColor', color).replace(/var\(--mg-plate, #[0-9A-Fa-f]+\)/g, plate),
  );
}

async function icon(svg, size, background, padding) {
  const inner = Math.round(size * (1 - padding * 2));
  const art = await sharp(svg, { density: 72 })
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: art, gravity: 'centre' }])
    .png()
    .toBuffer();
}

await mkdir(pub('brand'), { recursive: true });

// Patterns: bold (merchandise, feature bands) and subtle (behind text).
await writeFile(pub('brand/pattern-seigaiha.svg'), seigaiha({ ink: SLATE, paper: CREAM }));
await writeFile(pub('brand/pattern-seigaiha-subtle.svg'), seigaiha({ ink: '#E9E6DA', paper: CREAM }));

// Favicons: the mascot without motion lines reads best when small.
const favicon = await flatten(src('mascot-icon.svg'));
await writeFile(pub('favicon.svg'), favicon);
const clear = { r: 0, g: 0, b: 0, alpha: 0 };
await writeFile(pub('favicon-16x16.png'), await icon(favicon, 16, clear, 0));
await writeFile(pub('favicon-32x32.png'), await icon(favicon, 32, clear, 0));
await writeFile(pub('favicon.png'), await icon(favicon, 48, clear, 0));

// App icons and tiles: mascot on cream with room for masking.
await writeFile(pub('apple-touch-icon.png'), await icon(favicon, 180, CREAM, 0.12));
for (const size of [192, 512]) {
  await writeFile(pub(`android-chrome-${size}x${size}.png`), await icon(favicon, size, CREAM, 0.14));
}
for (const size of [70, 144, 150, 310]) {
  await writeFile(pub(`mstile-${size}x${size}.png`), await icon(favicon, size, CREAM, 0.18));
}

// Open Graph image: stacked logo on cream over a seigaiha band.
const logo = await sharp(await flatten(src('logo-stacked.svg')), { density: 72 })
  .resize({ height: 380 })
  .png()
  .toBuffer();
const tile = await sharp(Buffer.from(seigaiha({ ink: SLATE, paper: CREAM, scale: 0.6 }))).png().toBuffer();
const band = await sharp({ create: { width: 1200, height: 90, channels: 3, background: CREAM } })
  .composite([{ input: tile, tile: true, top: 0, left: 0 }])
  .png()
  .toBuffer();
const logoWidth = (await sharp(logo).metadata()).width;
await sharp({ create: { width: 1200, height: 630, channels: 3, background: CREAM } })
  .composite([
    { input: logo, top: 70, left: Math.round((1200 - logoWidth) / 2) },
    { input: band, top: 540, left: 0 },
  ])
  .webp({ quality: 90 })
  .toFile(pub('manhole-gallery-social-image.webp').pathname);

console.log('Brand assets written to public/.');
