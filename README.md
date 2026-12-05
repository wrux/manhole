# 🕳️ Website for Manhole · Gallery

An image gallery of manhole covers from around the world, built with [Astro](https://astro.build) and the [EmDash](https://github.com/emdash-cms/emdash) CMS, running on Cloudflare Workers with D1 (database) and R2 (media).

Feel free to fork this project or take code as you please.

## 🧞 Commands

Requires Node.js 24 (see `.node-version`) and [Caddy](https://caddyserver.com) (`brew install caddy`). All
commands are run from the root of the project:

| Command              | Action                                                          |
| :------------------- | :-------------------------------------------------------------- |
| `npm install`        | Installs dependencies                                           |
| `npm run dev`        | Starts the dev server at `http://manhole.localhost` with local D1 and R2 |
| `npm run dev:astro`  | Starts only the Astro dev server, at `localhost:4321`           |
| `npm run build`      | Prerenders the site from the **production** database to `./dist/` |
| `npm run build:local`| Prerenders from the local database (needs `npm run dev` running for photos) |
| `npm run preview`    | `build:local`, then serves it at `localhost:8787` with Wrangler |
| `npm run deploy`     | `build`, then deploys to Cloudflare                             |
| `npm run deploy:bootstrap` | First deploy only: builds from an empty database (see Deploying) |
| `npm run typecheck`  | Type-checks the project with `astro check`                      |
| `npm run cf-typegen` | Regenerates binding types after editing `wrangler.jsonc`        |

The CMS admin lives at `/_emdash/admin`. In development,
`/_emdash/api/setup/dev-bypass?content=0&redirect=/_emdash/admin` signs you in as a local admin.
Local D1 and R2 data live in `.wrangler/state` (not committed).

`npm run dev` (`scripts/dev.mjs`) puts Caddy in front of Astro on port 80, using the `Caddyfile`. If a Caddy is
already running for another project, it adds the `manhole.localhost` route to that one instead of replacing it,
re-adds it if that project reloads its config, and removes it when the dev server stops.

## 🗄️ Content

EmDash keeps the schema (posts, locations, the post ↔ location relation) and content in D1, and media in R2.
`src/lib/content.ts` holds the queries the pages use.

The public site is **prerendered** (`output: 'static'`): every page, `llms.txt` and `sitemap-pages.xml` is a
static file, and photos are resized at build time into `/_astro`. Only EmDash's own routes (`/_emdash/*`,
`sitemap.xml`) and the media files run in the Worker. So **after publishing a change in the admin, run
`npm run deploy`** to rebuild the pages from the production database. `astro.config.mjs` explains the build
modes (`MANHOLE_BUILD`). `seed/seed.json` only sets the site title and tagline on a
fresh database; it deliberately defines no collections, because a site package can only be imported into a site
with no relations.

### Loading the content into a fresh site

The content was migrated from Sanity into an EmDash site package, `migration/manhole.emdash` (≈ 95 MB, not
committed). It contains the schema, every entry with its original dates, credits, location links, and all images.
To load it into an empty site (local dev server or a fresh deployment):

```bash
npx emdash login --url <site-url>
npx emdash site import migration/manhole.emdash --url <site-url> --analyze
npx emdash site import migration/manhole.emdash --url <site-url> --plan <planDigest> --confirm
```

To make a new package from any running copy of the site:

```bash
npx emdash site export --url <site-url> --output migration/manhole.emdash
```

## 🎨 Brand assets

The logo, mascot expressions and badges in `src/assets/brand/` are traced from `design/brand-board.png`
(requires `brew install potrace`). Favicons, app icons, the Open Graph image and the seigaiha pattern tiles in
`public/` are generated from them.

```bash
npm run brand:trace   # board → src/assets/brand/*.svg (TRACE_SCALE=6 for print-grade detail)
npm run brand:build   # traced SVGs → favicons, OG image, patterns in public/
```

Use `<Logo>`, `<Mascot>` and `<Icon>` from `~/components` rather than the files directly. Colour tokens, type
scale and graphic elements (`.label-ticket`, `.label-location`, `.stamp`) live in
`src/styles/app.css`.

## 🧭 Pages and interactivity

Every page opens with the same pattern band (`src/components/PageHero.astro`): the homepage and country pages list
covers as `CoverCard`s, `/catalogue` lists them in a table, and a cover's own page shows the photograph beside its
story.

Browser behaviour is written as [sigmx](https://github.com/wrux/sigmx) attributes in the markup (the Countries
menu, the header's scrolled state, arrow-key previous/next on cover pages); there are no hand-written page scripts.
Astro's `<ClientRouter />` handles navigation, and the view transitions between pages are styled in
`src/styles/_animations.css`.

## ☁️ Deploying

The Worker (`manhole-gallery`, wrux account) is over the Workers Free plan's 3 MB compressed limit, so it needs
Workers Paid. Admin passkeys belong to `manhole.gallery` (EmDash's `siteUrl`); `EMDASH_ALLOWED_ORIGINS` in
`wrangler.jsonc` lets `preview.manhole.gallery` use them before launch.

```bash
npx wrangler login
npm run deploy
```

### First deploy and go-live

1. Enable R2 on the account (dashboard), then `npx wrangler r2 bucket create manhole-gallery-media`.
2. `npm run deploy:bootstrap`: deploys to `preview.manhole.gallery` with empty pages, creating the D1 database
   and session KV (the D1 `database_id` is already in `wrangler.jsonc`).
3. Open `https://preview.manhole.gallery/_emdash/admin`, create the admin account (passkey), then import the
   content package as above with `--url https://preview.manhole.gallery`.
4. `npm run deploy`: rebuilds every page from production content. Until the domain moves, photos can't be
   resized (they're fetched from `manhole.gallery`, still the old site), so pages use the original files.
5. Go live: in the dashboard, remove the `manhole.gallery` custom domain from the old `manhole` Worker (and
   disconnect its Git build), add `{ "pattern": "manhole.gallery", "custom_domain": true }` to `routes`,
   then `npm run deploy` again, which also resizes the photos now that the media is served there.
6. Once it's stable: retire the Sanity project and the old `manhole` Worker.
