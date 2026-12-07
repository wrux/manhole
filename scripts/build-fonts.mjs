#!/usr/bin/env node
/**
 * Subsets the brand fonts into src/assets/fonts, which astro.config.mjs serves
 * with Astro's local font provider (preloads and metric-matched fallbacks
 * included).
 *
 * Sources in design/fonts are Google Fonts' Latin variable files (weight axis
 * only). Each output keeps:
 * - Latin: Basic Latin, Latin-1 and typographic punctuation. Other scripts in
 *   place names (Japanese, Hindi, Russian...) use system fonts, as before.
 * - Only the OpenType features browsers apply by default, plus tabular figures.
 * - Only the weights the site uses: Fraunces 600–900 upright; Fraunces italic
 *   at 600 alone (every italic is unweighted, which resolves to 600).
 *
 * Usage: node scripts/build-fonts.mjs
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import subsetFont from 'subset-font';

const source = (file) => new URL(`../design/fonts/${file}`, import.meta.url);
const output = (file) => new URL(`../src/assets/fonts/${file}`, import.meta.url);

const RANGES = [
  [0x20, 0x7e], // Basic Latin
  [0xa0, 0xff], // Latin-1 Supplement
  [0x131, 0x131], // dotless i
  [0x152, 0x153], // Œ œ
  [0x2010, 0x2027], // dashes, quotes, bullets, ellipsis
  [0x2030, 0x203a], // per mille, primes, angle quotes
  [0x20ac, 0x20ac], // €
  [0x2122, 0x2122], // ™
];
const TEXT = RANGES.flatMap(([from, to]) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)),
).join('');

// Features browsers turn on by default, plus tnum for `tabular-nums`.
const FEATURES = ['ccmp', 'locl', 'mark', 'mkmk', 'kern', 'liga', 'clig', 'calt', 'rlig', 'rclt', 'tnum'];

const FONTS = [
  { from: 'fraunces-roman-google-latin.woff2', to: 'fraunces-roman.woff2', axes: { wght: { min: 600, max: 900 } } },
  { from: 'fraunces-italic-google-latin.woff2', to: 'fraunces-italic.woff2', axes: { wght: 600 } },
  { from: 'inter-google-latin.woff2', to: 'inter.woff2', axes: {} },
];

await mkdir(output(''), { recursive: true });
for (const { from, to, axes } of FONTS) {
  const input = await readFile(source(from));
  const subset = await subsetFont(input, TEXT, { targetFormat: 'woff2', keepFeatures: FEATURES, variationAxes: axes });
  await writeFile(output(to), subset);
  console.log(`${to.padEnd(22)} ${(input.length / 1024).toFixed(1)} KB → ${(subset.length / 1024).toFixed(1)} KB`);
}
