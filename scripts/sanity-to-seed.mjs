#!/usr/bin/env node
/**
 * One-off migration: export published content from the old Sanity dataset
 * into an EmDash seed file (`seed/content.json`).
 *
 * The output combines the schema from `seed/seed.json` with every location,
 * person (as a byline) and post. Images are referenced with `$media` URLs on
 * the Sanity CDN, pre-cropped to a square using the editor's crop + hotspot,
 * so they render exactly as they did before. `emdash seed` downloads them
 * into EmDash's media storage.
 *
 * Usage:
 *   node scripts/sanity-to-seed.mjs        # writes seed/content.json
 *   npx emdash seed seed/content.json      # applies it to ./data.db
 *   node scripts/restore-dates.mjs         # restores original timestamps
 */
import { readFile, writeFile } from 'node:fs/promises';

const PROJECT_ID = 'mjww87j1';
const DATASET = 'production';
const API = `https://${PROJECT_ID}.apicdn.sanity.io/v2024-01-01/data/query/${DATASET}`;
/** Longest edge of the square image stored in EmDash. */
const MAX_IMAGE_SIZE = 2048;

const query = `{
  "locations": *[_type == "location" && !(_id in path("drafts.**"))] | order(_createdAt asc),
  "people": *[_type == "person" && !(_id in path("drafts.**"))] | order(_createdAt asc),
  "posts": *[_type == "post" && !(_id in path("drafts.**"))] | order(_createdAt asc) {
    ...,
    mainImage { ..., asset-> { _id, url, altText, metadata { dimensions } } },
    gallery[] { ..., asset-> { _id, url, altText, metadata { dimensions } } }
  }
}`;

const url = new URL(API);
url.searchParams.set('query', query);
const res = await fetch(url);
if (!res.ok) throw new Error(`Sanity query failed: ${res.status} ${await res.text()}`);
const { result } = await res.json();

const clamp = (n, min, max) => Math.min(Math.max(n, min), max);

/**
 * Build a Sanity CDN URL for a square crop that matches what
 * `@sanity/image-url` produced with `.width(n).height(n)`: apply the
 * editor's crop, then take the largest square centred on the hotspot.
 */
function squareImageUrl(image) {
  const { url, metadata } = image.asset;
  const { width: W, height: H } = metadata.dimensions;
  const crop = image.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const hotspot = image.hotspot ?? { x: 0.5, y: 0.5 };

  const cropLeft = Math.round(crop.left * W);
  const cropTop = Math.round(crop.top * H);
  const cropWidth = Math.round(W * (1 - crop.left - crop.right));
  const cropHeight = Math.round(H * (1 - crop.top - crop.bottom));

  const side = Math.min(cropWidth, cropHeight);
  const left = clamp(Math.round(hotspot.x * W - side / 2), cropLeft, cropLeft + cropWidth - side);
  const top = clamp(Math.round(hotspot.y * H - side / 2), cropTop, cropTop + cropHeight - side);
  const size = Math.min(side, MAX_IMAGE_SIZE);

  const out = new URL(url);
  out.searchParams.set('rect', `${left},${top},${side},${side}`);
  out.searchParams.set('w', String(size));
  out.searchParams.set('h', String(size));
  out.searchParams.set('fm', 'jpg');
  out.searchParams.set('q', '90');
  return out.toString();
}

function media(image, { alt, filename }) {
  if (!image?.asset?.url) return undefined;
  return {
    $media: {
      url: squareImageUrl(image),
      alt: image.asset.altText || alt,
      filename,
    },
  };
}

/** Sanity Portable Text is already EmDash's rich-text format; just drop empties. */
const portableText = (blocks) => (Array.isArray(blocks) && blocks.length ? blocks : undefined);

const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const compact = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ''));

const schema = JSON.parse(await readFile(new URL('../seed/seed.json', import.meta.url), 'utf8'));

const bylines = result.people.map((person) =>
  compact({
    id: person._id,
    slug: person.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
    displayName: person.fullName,
    websiteUrl: person.website,
  }),
);

const locations = result.locations.map((loc) => ({
  id: loc._id,
  slug: loc.slug.current,
  status: 'published',
  data: compact({
    name: loc.name,
    name_localised: loc.nameLocalised,
    kind: loc.type ?? 'city',
    country_code: loc.type === 'country' ? loc.countryCode : undefined,
    emoji: loc.emoji,
  }),
}));

const locationIds = new Set(locations.map((l) => l.id));
const bylineIds = new Set(bylines.map((b) => b.id));

const posts = result.posts.map((post) => {
  const slug = post.slug.current;
  const gallery = (post.gallery ?? [])
    .map((image, i) =>
      compact({
        image: media(image, { alt: post.title, filename: `${slug}-gallery-${i + 1}.jpg` }),
        caption: image.caption,
      }),
    )
    .filter((row) => row.image);

  return compact({
    id: post._id,
    slug,
    status: 'published',
    data: compact({
      title: post.title,
      title_localised: post.titleLocalised,
      main_image: media(post.mainImage, { alt: post.title, filename: `${slug}.jpg` }),
      summary: portableText(post.summary),
      body: portableText(post.body),
      locations: (post.locations ?? [])
        .map((ref) => ref._ref)
        .filter((id) => locationIds.has(id))
        .map((id) => `$ref:${id}`),
      gallery: gallery.length ? gallery : undefined,
    }),
    bylines: (post.credits ?? [])
      .filter((credit) => bylineIds.has(credit.person?._ref))
      .map((credit) =>
        compact({
          byline: credit.person._ref,
          roleLabel: capitalise(credit.type ?? 'author') + (credit.note ? `: ${credit.note}` : ''),
        }),
      ),
  });
});

const seed = {
  ...schema,
  meta: { ...schema.meta, description: `${schema.meta.description} (migrated from Sanity)` },
  bylines,
  // Locations must come before posts so `$ref:` links resolve.
  content: { locations, posts },
};

await writeFile(new URL('../seed/content.json', import.meta.url), JSON.stringify(seed, null, 2) + '\n');

// Original timestamps, restored after seeding by scripts/restore-dates.mjs.
const dates = Object.fromEntries(
  ['locations', 'posts'].map((collection) => [
    collection,
    Object.fromEntries(
      result[collection].map((doc) => [
        doc.slug.current,
        { createdAt: doc._createdAt, updatedAt: doc._updatedAt },
      ]),
    ),
  ]),
);
await writeFile(new URL('../seed/content-dates.json', import.meta.url), JSON.stringify(dates, null, 2) + '\n');

console.log(
  `Wrote seed/content.json: ${locations.length} locations, ${bylines.length} bylines, ${posts.length} posts.`,
);
