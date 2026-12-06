import { defineConfig, fontProviders } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import sigmx from '@sigmx/astro';
import tailwindcss from '@tailwindcss/vite';
import { d1, r2 } from '@emdash-cms/cloudflare';
import emdash from 'emdash/astro';
import stripCssPolyfills, { stripCssPolyfillsFromPages } from './plugins/strip-css-polyfills.mjs';
import socialCards from './plugins/social-cards.mjs';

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
  // inlineStylesheets: the whole stylesheet (a few KB compressed) goes in each
  // page's <head>, so first paint waits on no CSS request.
  build: { format: 'file', inlineStylesheets: 'always' },
  trailingSlash: 'never',
  adapter: cloudflare({
    // Only a production build reads the production database (`remote` in wrangler.jsonc).
    remoteBindings: target === 'production',
    ...(target === 'bootstrap' && { persistState: { path: '.wrangler/bootstrap' } }),
  }),
  // `class`: components scope their styles with a short class rather than a
  // data-astro-cid-* attribute on every element (smaller HTML and CSS).
  scopedStyleStrategy: 'class',
  image: {
    layout: 'constrained',
    // Astro's generic responsive-image CSS (every object-fit/position variant)
    // is left out; the reset and component styles cover what the site uses.
    responsiveStyles: false,
    // Photos are resized at build time; a short list keeps that to a few files per
    // photo (each in AVIF and WebP). A photo gets the widths up to twice its
    // declared width: cards (480) up to 960, the cover page photo (720) up to 1440.
    breakpoints: [320, 480, 640, 960, 1440],
  },
  integrations: [
    react(),
    // Browser interactivity: sigmx attributes in the markup; only the plugins in use are shipped.
    sigmx({ plugins: 'auto' }),
    stripCssPolyfillsFromPages(),
    // A 1200 × 630 share card per cover, made from its photo after the build.
    socialCards(),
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
    plugins: [tailwindcss(), stripCssPolyfills()],
    server: { strictPort: true },
  },
  // Brand typefaces: Fraunces for display, Inter for the interface. Subset files
  // made by scripts/build-fonts.mjs (`npm run fonts:build`) from design/fonts.
  fonts: [
    {
      provider: fontProviders.local(),
      name: 'Fraunces',
      cssVariable: '--font-fraunces',
      fallbacks: ['Georgia', 'serif'],
      options: {
        variants: [
          { src: ['./src/assets/fonts/fraunces-roman.woff2'], weight: '600 900', style: 'normal' },
          // Static 600: every italic is unweighted, which resolves to it.
          { src: ['./src/assets/fonts/fraunces-italic.woff2'], weight: 600, style: 'italic' },
        ],
      },
    },
    {
      provider: fontProviders.local(),
      name: 'Inter',
      cssVariable: '--font-inter',
      fallbacks: ['ui-sans-serif', 'system-ui', 'sans-serif'],
      options: {
        // 800 is for the brand labels (ticket, location, stamp).
        variants: [{ src: ['./src/assets/fonts/inter.woff2'], weight: '400 800', style: 'normal' }],
      },
    },
  ],
  devToolbar: { enabled: false },
});
