#!/usr/bin/env node
/**
 * Trace the logo and mascot artwork on design/brand-board.png into SVGs in
 * src/assets/brand/.
 *
 * Each asset is cropped from the board, upscaled, and every pixel is snapped
 * to the nearest brand colour. Each colour becomes a mask that potrace turns
 * into a path, and the layers are stacked back together:
 *
 *   plate   the character's own cream fill (eyes, grate, hands), found as
 *           everything not connected to the board background. Themeable via
 *           --mg-plate so the art works on cream and on ink.
 *   ink     outlines and solid areas, drawn in currentColor.
 *   rust / mustard / slate   accent colours, fixed to the brand palette.
 *
 * Requires the potrace CLI (brew install potrace).
 * Usage: node scripts/trace-brand.mjs [asset-name ...]
 *   TRACE_SCALE (default 3) upscales before tracing; 6 gives print-grade detail at ~3× the size.
 *   TRACE_OPT (default 1.0) is the potrace curve optimisation tolerance.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const BOARD = new URL('../design/brand-board.png', import.meta.url).pathname;
const OUTLINE_BOARD = new URL('../design/logo-outline-board.webp', import.meta.url).pathname;
const OUT = new URL('../src/assets/brand/', import.meta.url).pathname;
const SCALE = Number(process.env.TRACE_SCALE ?? 3);
const OPT_TOLERANCE = process.env.TRACE_OPT ?? '1.0';

/** Colours as they appear on the board, and what each one becomes. */
const SAMPLES = [
  { rgb: [0xfd, 0xf5, 0xe8], cls: 'cream' },
  { rgb: [0xff, 0xff, 0xff], cls: 'cream' },
  { rgb: [0xb0, 0xab, 0xa0], cls: 'cream' }, // camera body greys
  { rgb: [0x17, 0x26, 0x2e], cls: 'ink' },
  { rgb: [0x00, 0x00, 0x00], cls: 'ink' },
  { rgb: [0x55, 0x55, 0x55], cls: 'ink' },
  { rgb: [0xde, 0x50, 0x22], cls: 'rust' },
  { rgb: [0xf8, 0xb8, 0x17], cls: 'mustard' },
  { rgb: [0x54, 0x86, 0x9f], cls: 'slate' },
];

/**
 * Light-on-dark outline art: the cream linework is what gets drawn (as the
 * `ink` layer, i.e. currentColor) and the dark board is background, with no
 * plate, so the mascot's interior stays transparent over dark surfaces.
 */
const OUTLINE_SAMPLES = [
  { rgb: [0x15, 0x20, 0x2c], cls: 'cream' },
  { rgb: [0xfc, 0xf7, 0xeb], cls: 'ink' },
];

const FILLS = {
  plate: 'var(--mg-plate, #F8F4E9)',
  ink: 'currentColor',
  rust: '#D5543C',
  mustard: '#E7B744',
  slate: '#7FA7BC',
};

/**
 * Board regions, in board pixels: [left, top, right, bottom].
 * `erase` blanks rectangles that intrude (headings), `drop` removes whole shapes
 * lying inside a rectangle (motion lines), and `plate` limits the cream fill to
 * the character so letter counters stay transparent.
 */
/** The ® beside the wordmark on the board; the brand uses the logo without it. */
const REGISTERED = [762, 178, 792, 208];

const ASSETS = {
  // Boxes on the primary lock-up stop short of the divider (x 383) and the
  // caption below (y 228), but clear the hole's ring and the motion lines.
  'logo-primary': { box: [70, 24, 795, 225], erase: [[60, 10, 200, 40]], drop: [REGISTERED], plate: [[70, 24, 385, 225]] },
  'logo-stacked': { box: [42, 252, 272, 430], drop: [[246, 402, 270, 426]], plate: [[42, 252, 272, 352]] },
  wordmark: { box: [398, 60, 795, 215], drop: [REGISTERED], plate: [] },
  'mascot-mark': { box: [70, 24, 378, 225], erase: [[60, 10, 200, 40]] },
  // Favicon source: the mascot mark without its motion lines.
  'mascot-icon': { box: [70, 24, 378, 225], erase: [[60, 10, 200, 40]], drop: [[290, 20, 380, 100]] },
  'mascot-wink': { box: [1073, 58, 1272, 197] },
  'mascot-camera': { box: [1305, 58, 1505, 197] },
  // The left arm and the book's right corner reach past a tighter box.
  'mascot-map': { box: [856, 236, 1064, 416] },
  'mascot-explorer': { box: [1075, 215, 1277, 417] },
  'mascot-sleepy': { box: [1305, 238, 1505, 407] },
  // Outline variant for dark backgrounds, from design/logo-outline-board.webp.
  'mascot-outline': { source: OUTLINE_BOARD, samples: OUTLINE_SAMPLES, box: [165, 232, 686, 584], plate: [] },
  'wordmark-outline': {
    source: OUTLINE_BOARD,
    samples: OUTLINE_SAMPLES,
    box: [718, 330, 1392, 562],
    drop: [[1330, 500, 1390, 560]],
    plate: [],
  },
  'badge-grate': { box: [343, 768, 462, 884] },
  'badge-sakura': { box: [468, 768, 580, 884] },
  'badge-waves': { box: [583, 768, 700, 884] },
};

function classify(r, g, b, samples = SAMPLES) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const [sr, sg, sb] = samples[i].rgb;
    const d = (r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return samples[best].cls;
}

const inside = (x, y, rects) => rects.some(([l, t, r, b]) => x >= l && x < r && y >= t && y < b);

async function trace(name, { source = BOARD, samples = SAMPLES, box, erase = [], drop = [], plate }) {
  const [left, top, right, bottom] = box;
  const width = (right - left) * SCALE;
  const height = (bottom - top) * SCALE;
  const { data } = await sharp(source)
    .extract({ left, top, width: right - left, height: bottom - top })
    .resize(width, height, { kernel: 'lanczos3' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const toBoard = (x, y) => [left + x / SCALE, top + y / SCALE];
  const classes = new Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const [bx, by] = toBoard(i % width, Math.floor(i / width));
    classes[i] = inside(bx, by, erase) ? 'cream' : classify(data[i * 3], data[i * 3 + 1], data[i * 3 + 2], samples);
  }

  // Background: cream pixels reachable from the crop edge.
  const background = new Uint8Array(width * height);
  const stack = [];
  for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
  while (stack.length) {
    const i = stack.pop();
    if (background[i] || classes[i] !== 'cream') continue;
    background[i] = 1;
    const x = i % width;
    if (x > 0) stack.push(i - 1);
    if (x < width - 1) stack.push(i + 1);
    if (i >= width) stack.push(i - width);
    if (i < width * (height - 1)) stack.push(i + width);
  }

  // Drop whole shapes that sit entirely inside a `drop` rectangle.
  if (drop.length) {
    const seen = new Uint8Array(width * height);
    for (let start = 0; start < width * height; start++) {
      if (background[start] || seen[start]) continue;
      const component = [];
      const queue = [start];
      seen[start] = 1;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      while (queue.length) {
        const i = queue.pop();
        component.push(i);
        const x = i % width;
        const y = Math.floor(i / width);
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
        for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
          if (n >= 0 && n < width * height && !background[n] && !seen[n]) {
            seen[n] = 1;
            queue.push(n);
          }
        }
      }
      const [bx0, by0] = toBoard(x0, y0);
      const [bx1, by1] = toBoard(x1, y1);
      if (drop.some(([l, t, r, b]) => bx0 >= l && by0 >= t && bx1 <= r && by1 <= b)) {
        for (const i of component) background[i] = 1;
      }
    }
  }

  const layers = {
    plate: (i) => {
      if (background[i]) return false;
      if (!plate) return true;
      const [bx, by] = toBoard(i % width, Math.floor(i / width));
      return inside(bx, by, plate);
    },
    ink: (i) => !background[i] && classes[i] === 'ink',
    rust: (i) => !background[i] && classes[i] === 'rust',
    mustard: (i) => !background[i] && classes[i] === 'mustard',
    slate: (i) => !background[i] && classes[i] === 'slate',
  };

  // Content bounds, so the viewBox hugs the artwork.
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let i = 0; i < width * height; i++) {
    if (background[i]) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const dir = mkdtempSync(join(tmpdir(), 'trace-'));
  const groups = [];
  try {
    for (const [layer, test] of Object.entries(layers)) {
      const rowBytes = Math.ceil(width / 8);
      const bits = Buffer.alloc(rowBytes * height);
      let count = 0;
      for (let i = 0; i < width * height; i++) {
        if (!test(i)) continue;
        count++;
        const x = i % width;
        const y = Math.floor(i / width);
        bits[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
      if (count < 40 * SCALE * SCALE) continue; // ignore stray specks
      const pbm = join(dir, `${layer}.pbm`);
      writeFileSync(pbm, Buffer.concat([Buffer.from(`P4\n${width} ${height}\n`), bits]));
      const svg = execFileSync('potrace', [pbm, '-b', 'svg', '-o', '-', '-t', String(4 * SCALE), '-a', '1.1', '-O', OPT_TOLERANCE, '--flat'], {
        encoding: 'utf8',
      });
      const transform = svg.match(/<g transform="([^"]+)"/)[1];
      const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1].replace(/\s+/g, ' ').trim());
      groups.push(`<path fill="${FILLS[layer]}" transform="${transform}" d="${paths.join(' ')}"/>`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const pad = 2 * SCALE;
  const vb = [minX - pad, minY - pad, maxX - minX + 2 * pad, maxY - minY + 2 * pad];
  const output = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" fill-rule="evenodd">\n  ${groups.join('\n  ')}\n</svg>\n`;
  writeFileSync(join(OUT, `${name}.svg`), output);
  console.log(`${name}.svg  ${(output.length / 1024).toFixed(1)} KiB`);
}

mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
for (const [name, spec] of Object.entries(ASSETS)) {
  if (only.length && !only.includes(name)) continue;
  await trace(name, spec);
}
void readFileSync;
