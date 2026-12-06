/**
 * Writes the cover copy in content/post-copy.json to an EmDash site: each
 * post's summary, body, photo alt text and (where fixed) title, plus its SEO
 * panel (search title and description), then publishes it.
 *
 *   node scripts/apply-post-copy.mjs                                 # local dev server (dev bypass)
 *   node scripts/apply-post-copy.mjs --url https://manhole.gallery   # production (after `npx emdash login`)
 *   … --dry-run                                                       # show what would change
 *   … --only nara-the-deer-city,kobe-city                             # just these posts
 *
 * Production needs a token: EMDASH_TOKEN, or the one `npx emdash login --url <url>` stores.
 * Pages are prerendered, so rebuild and deploy afterwards (`npm run deploy`).
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { EmDashClient } from 'emdash/client';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4321' },
    'dry-run': { type: 'boolean', default: false },
    only: { type: 'string' },
    file: { type: 'string', default: new URL('../content/post-copy.json', import.meta.url).pathname },
  },
});

const baseUrl = args.url.replace(/\/$/, '');
const isLocal = /localhost|127\.0\.0\.1/.test(baseUrl);
const token = process.env.EMDASH_TOKEN || storedToken(baseUrl);
if (!isLocal && !token) {
  console.error(`No token for ${baseUrl}: run \`npx emdash login --url ${baseUrl}\` or set EMDASH_TOKEN.`);
  process.exit(1);
}
const client = new EmDashClient({ baseUrl, ...(token ? { token } : { devBypass: true }) });

const only = args.only?.split(',').map((s) => s.trim());
const copy = JSON.parse(readFileSync(args.file, 'utf8')).filter((p) => !only || only.includes(p.slug));

const key = () => randomBytes(6).toString('hex');
const blocks = (paragraphs) =>
  paragraphs.map((text) => ({
    _key: key(),
    _type: 'block',
    style: 'normal',
    markDefs: [],
    children: [{ _key: key(), _type: 'span', marks: [], text }],
  }));

let failed = 0;
for (const post of copy) {
  try {
    await retry(() => write(post));
  } catch (error) {
    failed++;
    console.error(`✗ ${post.slug}: ${error instanceof Error ? error.message : error}`);
  }
}
console.log(`${copy.length - failed}/${copy.length} posts ${args['dry-run'] ? 'checked' : 'written'} on ${baseUrl}.`);
process.exit(failed ? 1 : 0);

async function write(post) {
  const item = await client.get('posts', post.slug, { raw: true });
  const data = {
    ...(post.title && post.title !== item.data.title && { title: post.title }),
    summary: blocks([post.summary]),
    body: blocks(post.body),
    ...(item.data.main_image && { main_image: { ...item.data.main_image, alt: post.alt } }),
  };
  const seo = { title: post.seo_title, description: post.seo_description };
  if (args['dry-run']) {
    console.log(`${post.slug}: ${Object.keys(data).join(', ')} + seo (“${seo.title}”)`);
    return;
  }
  // The client's update() doesn't pass `seo` through, so call the API directly.
  const updated = await client.request('PUT', `/content/posts/${encodeURIComponent(item.id)}`, {
    data,
    seo,
    ...(item._rev && { _rev: item._rev }),
  });
  if (updated.item?.draftRevisionId) await client.publish('posts', item.id);
  console.log(`✓ ${post.slug}`);
}

/** Retries a write the Worker turned away (503/429 under a burst of writes), with a growing pause. */
async function retry(fn, attempts = 4) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i >= attempts || !/HTTP (503|429)/.test(String(error?.message))) throw error;
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

/** The access token `npx emdash login` saved for this URL, if it hasn't expired. */
function storedToken(url) {
  try {
    const store = JSON.parse(readFileSync(`${homedir()}/.config/emdash/auth.json`, 'utf8'));
    const cred = store[new URL(url).origin];
    return cred?.accessToken && new Date(cred.expiresAt) > new Date() ? cred.accessToken : undefined;
  } catch {
    return undefined;
  }
}
