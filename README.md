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

The Worker is over the Workers Free plan's 3 MB compressed size limit, so it needs Workers Paid.

```bash
npx wrangler login
npm run deploy
```

The first deploy creates the `manhole-gallery` D1 database, `manhole-gallery-media` R2 bucket and session KV
namespace. Then open `/_emdash/admin` on the deployed site to create the admin account, and import the content
package as above.
