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

/** A superellipse (|x|^n + |y|^n = 1) filling a 100 × 100 box: the iOS-style squircle. */
function squircle(n = 5, steps = 120) {
  const points = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const x = 50 + 50 * Math.sign(c) * Math.abs(c) ** (2 / n);
    const y = 50 + 50 * Math.sign(s) * Math.abs(s) ** (2 / n);
    points.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `M${points.join('L')}Z`;
}

/** The art centred on a squircle, as a square SVG. */
function squircleTile(svg, background, inset = 8) {
  const viewBox = svg.match(/viewBox="([^"]+)"/)[1];
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const size = 100 - inset * 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <path fill="${background}" d="${squircle()}"/>
  <svg x="${inset}" y="${inset}" width="${size}" height="${size}" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet" fill-rule="evenodd">${inner}</svg>
</svg>
`);
}

/** A wide tile: the art at the tile's height (less padding), centred. */
async function wideTile(svg, width, height, background, padding) {
  const art = await icon(svg, height, { r: 0, g: 0, b: 0, alpha: 0 }, padding);
  return sharp({ create: { width, height, channels: 4, background } })
    .composite([{ input: art, gravity: 'centre' }])
    .png()
    .toBuffer();
}

/** Packs square PNGs into an .ico container (PNG-compressed entries). */
function ico(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const png of pngs) {
    const size = png.readUInt32BE(16); // IHDR width
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...pngs]);
}

await mkdir(pub('brand'), { recursive: true });

// Patterns: bold (merchandise, feature bands) and subtle (behind text).
await writeFile(pub('brand/pattern-seigaiha.svg'), seigaiha({ ink: SLATE, paper: CREAM }));
await writeFile(pub('brand/pattern-seigaiha-subtle.svg'), seigaiha({ ink: '#E9E6DA', paper: CREAM }));

// Logo and mascot files for <img>: colours baked in, so pages reference one
// cached file instead of inlining ~15 KB of paths each time. Outline variants
// are cream linework for dark backgrounds; the rest ink on a cream plate.
await mkdir(pub('brand/img'), { recursive: true });
for (const name of [
  'logo-primary',
  'logo-stacked',
  'wordmark',
  'wordmark-outline',
  'mascot-mark',
  'mascot-outline',
  'mascot-wink',
  'mascot-camera',
  'mascot-map',
  'mascot-explorer',
  'mascot-sleepy',
]) {
  const color = name.endsWith('-outline') ? CREAM : INK;
  await writeFile(pub(`brand/img/${name}.svg`), await flatten(src(`${name}.svg`), { color }));
}

// Favicons: the mascot without motion lines reads best when small, on a cream
// squircle so it stands out on light and dark tab strips alike.
const favicon = await flatten(src('mascot-icon.svg'));
const faviconTile = squircleTile(favicon.toString(), CREAM);
await writeFile(pub('favicon.svg'), faviconTile);
const clear = { r: 0, g: 0, b: 0, alpha: 0 };
await writeFile(pub('favicon-16x16.png'), await icon(faviconTile, 16, clear, 0));
await writeFile(pub('favicon-32x32.png'), await icon(faviconTile, 32, clear, 0));
await writeFile(pub('favicon.png'), await icon(faviconTile, 48, clear, 0));

// App icons and tiles: mascot on cream with room for masking.
await writeFile(pub('apple-touch-icon.png'), await icon(favicon, 180, CREAM, 0.12));
for (const size of [192, 512]) {
  await writeFile(pub(`android-chrome-${size}x${size}.png`), await icon(favicon, size, CREAM, 0.14));
}
for (const size of [70, 144, 150, 310]) {
  await writeFile(pub(`mstile-${size}x${size}.png`), await icon(favicon, size, CREAM, 0.18));
}
await writeFile(pub('mstile-310x150.png'), await wideTile(favicon, 310, 150, CREAM, 0.18));

// favicon.ico for browsers and tools that ask for it directly: 16, 32 and 48px PNGs in one file.
await writeFile(pub('favicon.ico'), ico(await Promise.all([16, 32, 48].map((size) => icon(faviconTile, size, clear, 0)))));

// Safari pinned tab: one-colour silhouette. Only the ink shapes, so the cream
// plate and slate ring drop out and read as cut-outs; Safari tints it with `color`.
const mascot = await readFile(src('mascot-icon.svg'), 'utf8');
await writeFile(
  pub('safari-pinned-tab.svg'),
  mascot.replace(/\s*<path fill="(?!currentColor")[^"]*"[^>]*\/>/g, '').replaceAll('currentColor', '#000'),
);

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
const social = sharp({ create: { width: 1200, height: 630, channels: 3, background: CREAM } }).composite([
  { input: logo, top: 70, left: Math.round((1200 - logoWidth) / 2) },
  { input: band, top: 540, left: 0 },
]);
// JPEG is what the pages share: every link-preview crawler reads it. The WebP
// stays for links shared before the switch.
await social.clone().jpeg({ quality: 88, mozjpeg: true }).toFile(pub('manhole-gallery-social-image.jpg').pathname);
await social.clone().webp({ quality: 90 }).toFile(pub('manhole-gallery-social-image.webp').pathname);

console.log('Brand assets written to public/.');
