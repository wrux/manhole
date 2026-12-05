# 🕳️ Website for Manhole · Gallery

An image gallery of manhole covers from around the world, built with [Astro](https://astro.build) and the [EmDash](https://github.com/emdash-cms/emdash) CMS, running on Cloudflare Workers with D1 (database) and R2 (media).

Feel free to fork this project or take code as you please.

## 🧞 Commands

Requires Node.js 24 (see `.node-version`). All commands are run from the root of the project:

| Command              | Action                                                          |
| :------------------- | :-------------------------------------------------------------- |
| `npm install`        | Installs dependencies                                           |
| `npm run dev`        | Starts the dev server at `localhost:4321` with local D1 and R2  |
| `npm run build`      | Builds the Worker to `./dist/`                                  |
| `npm run preview`    | Builds and runs the Worker locally with Wrangler                |
| `npm run deploy`     | Builds and deploys to Cloudflare                                |
| `npm run typecheck`  | Type-checks the project with `astro check`                      |
| `npm run cf-typegen` | Regenerates binding types after editing `wrangler.jsonc`        |

The CMS admin lives at `/_emdash/admin`. In development,
`/_emdash/api/setup/dev-bypass?content=0&redirect=/_emdash/admin` signs you in as a local admin.
Local D1 and R2 data live in `.wrangler/state` (not committed).

## 🗄️ Content

EmDash keeps the schema (posts, locations, the post ↔ location relation) and content in D1, and media in R2.
`src/lib/content.ts` holds the queries the pages use. `seed/seed.json` only sets the site title and tagline on a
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
scale and graphic elements (`.label-ticket`, `.label-location`, `.stamp`, `.pattern-seigaiha`) live in
`src/styles/app.css`.

## 🛣️ The street

The homepage hero is an endless WebGL2 pavement of every cover in the collection (`src/components/Street.astro`,
`src/scripts/street/`). It uses no 3D library: photos stream into one texture atlas, the ground is ray-cast per
pixel with a seigaiha pattern, and covers are instanced quads (three draw calls in all). Covers lift to face the
camera on hover and open their page on click; the pavement drags with inertia. It pauses when off-screen, starts
paused for `prefers-reduced-motion`, has a pause button, and falls back to the static pattern without WebGL2.

Tune the camera, fog and drift at the top of `src/scripts/street/street.ts`.

## ☁️ Deploying

The Worker is over the Workers Free plan's 3 MB compressed size limit, so it needs Workers Paid.

```bash
npx wrangler login
npm run deploy
```

The first deploy creates the `manhole-gallery` D1 database, `manhole-gallery-media` R2 bucket and session KV
namespace. Then open `/_emdash/admin` on the deployed site to create the admin account, and import the content
package as above.
