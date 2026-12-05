# 🕳️ Website for Manhole · Gallery

An image gallery of manhole covers from around the world, built with [Astro](https://astro.build) and the [EmDash](https://github.com/emdash-cms/emdash) CMS.

Feel free to fork this project or take code as you please.

## 🧞 Commands

Requires Node.js 24 (see `.node-version`). All commands are run from the root of the project:

| Command                  | Action                                                      |
| :----------------------- | :---------------------------------------------------------- |
| `npm install`            | Installs dependencies                                       |
| `npm run dev`            | Starts the dev server at `localhost:4321`                   |
| `npm run build`          | Builds the server to `./dist/`                              |
| `npm start`              | Runs the built server                                       |
| `npm run typecheck`      | Type-checks the project with `astro check`                  |

The CMS admin lives at `/_emdash/admin`. In development,
`/_emdash/api/setup/dev-bypass?content=0&redirect=/_emdash/admin` signs you in as a local admin.

## 🗄️ Content

EmDash stores schema and content in a database (SQLite at `./data.db` locally) and media in `./uploads`.
Neither is committed.

- `seed/seed.json` — the schema (posts, locations, the post ↔ location relation). Applied automatically to a fresh database.
- `seed/content.json` — the schema plus every post, location and credit exported from the old Sanity dataset.
- `src/lib/content.ts` — the queries the pages use.

### Importing the content into a fresh database

```bash
npm run migrate:seed    # apply seed/content.json and download images
npm run migrate:dates   # restore the original publish dates
```

`npm run migrate:export` regenerates `seed/content.json` from Sanity, for as long as the Sanity dataset exists.
