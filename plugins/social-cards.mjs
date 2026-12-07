/**
 * Share cards: a 1200 × 630 JPEG per cover (`/og/post/<slug>.jpg`), the size
 * link previews (Facebook, LinkedIn, X, Slack, iMessage…) show full width
 * without cropping. The photo is square, so on its own the 1.91:1 crop cut the
 * top and bottom off the cover; the card puts the whole photo on the right and
 * the stacked logo over a seigaiha band on the left.
 *
 * Made after the build, in Node: pages prerender in workerd, which has no
 * sharp. Each cover page names its card in og:image; this reads the page's
 * own 960w photo (already resized into /_astro) and writes the card beside it.
 * A page whose photo can't be found falls back to the site's default image.
 */

const WIDTH = 1200;
const HEIGHT = 630;
const CREAM = '#F8F4E9';
const DEFAULT_IMAGE = '/manhole-gallery-social-image.jpg';

export default function socialCards() {
  return {
    name: 'manhole:social-cards',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const { mkdir, readdir, readFile, writeFile } = await import('node:fs/promises');
        const { fileURLToPath } = await import('node:url');
        const { default: sharp } = await import('sharp');
        const root = fileURLToPath(dir);
        const publicDir = fileURLToPath(new URL('../public/', import.meta.url));

        const panelWidth = WIDTH - HEIGHT;
        const logo = await sharp(await readFile(`${publicDir}brand/img/logo-stacked.svg`), { density: 144 })
          .resize({ width: panelWidth - 120, height: 380, fit: 'inside' })
          .png()
          .toBuffer();
        const pattern = await sharp(await readFile(`${publicDir}brand/pattern-seigaiha.svg`), { density: 43 })
          .png()
          .toBuffer();
        const band = await sharp({ create: { width: panelWidth, height: 90, channels: 3, background: CREAM } })
          .composite([{ input: pattern, tile: true, top: 0, left: 0 }])
          .png()
          .toBuffer();
        const logoMeta = await sharp(logo).metadata();

        await mkdir(`${root}og/post`, { recursive: true });
        let made = 0;
        const missing = [];
        for (const entry of await readdir(`${root}post`)) {
          if (!entry.endsWith('.html')) continue;
          const slug = entry.slice(0, -5);
          const file = `${root}post/${entry}`;
          let html = await readFile(file, 'utf8');
          const photo = coverPhoto(html);
          if (!photo) {
            missing.push(slug);
            html = html.replaceAll(`/og/post/${slug}.jpg`, DEFAULT_IMAGE);
            await writeFile(file, html);
            continue;
          }
          const square = await sharp(`${root}${photo.slice(1)}`).resize(HEIGHT, HEIGHT, { fit: 'cover' }).toBuffer();
          await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: CREAM } })
            .composite([
              { input: logo, top: Math.round((HEIGHT - 90 - logoMeta.height) / 2), left: Math.round((panelWidth - logoMeta.width) / 2) },
              { input: band, top: HEIGHT - 90, left: 0 },
              { input: square, top: 0, left: panelWidth },
            ])
            .jpeg({ quality: 82, mozjpeg: true })
            .toFile(`${root}og/post/${slug}.jpg`);
          made++;
        }
        logger.info(`Made ${made} share cards.`);
        if (missing.length) logger.warn(`No photo for share cards (default image used): ${missing.join(', ')}`);
      },
    },
  };
}

/** The 960w WebP of the page's cover photo (`data-cover-photo`), as a site path. */
function coverPhoto(html) {
  const at = html.indexOf('data-cover-photo=');
  if (at === -1) return undefined;
  const img = html.slice(at, html.indexOf('</picture>', at));
  const srcset = img.match(/<img[^>]*\ssrcset="([^"]+)"/)?.[1];
  const candidates = (srcset ?? '').split(',').map((c) => c.trim().split(/\s+/));
  const pick = candidates.find(([, w]) => w === '960w') ?? candidates.at(-1);
  return pick?.[0]?.startsWith('/') ? pick[0] : undefined;
}
