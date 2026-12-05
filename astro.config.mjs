import { defineConfig, fontProviders } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import sigmx from '@sigmx/astro';
import tailwindcss from '@tailwindcss/vite';
import { d1, r2 } from '@emdash-cms/cloudflare';
import emdash from 'emdash/astro';

const SITE = 'https://manhole.gallery';

/*
 * The site is prerendered: content changes once or twice a year, so every
 * page is a static file and a publish is followed by a rebuild and deploy.
 * EmDash's admin, API and media routes stay on demand in the Worker.
 *
 * What a build reads its content from (MANHOLE_BUILD):
 * - unset (`npm run build` / `npm run deploy`): the production D1 database
 *   through a remote binding, with photos downloaded from the live site to
 *   resize them.
 * - `local` (`npm run build:local` / `npm run preview`): the local D1 in
 *   .wrangler/state, with photos from the dev server (`npm run dev` running).
 * - `bootstrap` (`npm run deploy:bootstrap`): an empty database, for the
 *   first deploy, before production has any content (see README).
 */
const building = process.argv.includes('build');
const target = building ? (process.env.MANHOLE_BUILD ?? 'production') : 'dev';
// Where EmDash says its media lives; prerendered pages fetch photos from it to
// resize (a 404 fails the build). MEDIA_ORIGIN overrides it for a one-off build
// while the domain points elsewhere, e.g. https://preview.manhole.gallery. It is
// also EmDash's siteUrl, which sets the passkey domain, so rebuild without it after.
const mediaOrigin =
  (building && process.env.MEDIA_ORIGIN) ||
  { production: SITE, bootstrap: SITE, local: 'http://localhost:4321' }[target];

// https://astro.build/config
export default defineConfig({
  site: SITE,
  output: 'static',
  // post/x.html, served at /post/x: the URLs in links, canonicals and sitemaps,
  // with no trailing-slash redirect.
  build: { format: 'file' },
  trailingSlash: 'never',
  adapter: cloudflare({
    // Only a production build reads the production database (`remote` in wrangler.jsonc).
    remoteBindings: target === 'production',
    ...(target === 'bootstrap' && { persistState: { path: '.wrangler/bootstrap' } }),
  }),
  image: {
    layout: 'constrained',
    responsiveStyles: true,
    // Photos are resized at build time; a short list keeps that to a few files per
    // photo. Photos are declared at most 720 wide, so 1440 covers 2x screens.
    breakpoints: [480, 720, 960, 1440],
  },
  integrations: [
    react(),
    // Browser interactivity: sigmx attributes in the markup; only the plugins in use are shipped.
    sigmx({ plugins: 'auto' }),
    emdash({
      // Bindings are declared in wrangler.jsonc.
      database: d1({ binding: 'DB', session: 'auto', coalesce: true }),
      storage: r2({ binding: 'MEDIA' }),
      // Dev leaves it unset so media URLs follow the request (manhole.localhost).
      ...(mediaOrigin && { siteUrl: mediaOrigin }),
    }),
  ],
  // Caddy proxies http://manhole.localhost to this port (see Caddyfile), so it must not drift.
  server: { port: 4321 },
  vite: {
    plugins: [tailwindcss()],
    server: { strictPort: true },
  },
  // Brand typefaces: Fraunces for display, Inter for the interface.
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'Fraunces',
      cssVariable: '--font-fraunces',
      weights: [600, 700, 900],
      styles: ['normal', 'italic'],
      fallbacks: ['Georgia', 'serif'],
    },
    {
      provider: fontProviders.google(),
      name: 'Inter',
      cssVariable: '--font-inter',
      // 800 for the brand labels (ticket, location, stamp).
      weights: [400, 500, 600, 700, 800],
      styles: ['normal'],
      fallbacks: ['ui-sans-serif', 'system-ui', 'sans-serif'],
    },
  ],
  devToolbar: { enabled: false },
});
