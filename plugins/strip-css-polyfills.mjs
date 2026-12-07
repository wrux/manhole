/**
 * Removes Tailwind's `@layer properties { @supports (...) { *, ::before ... } }`
 * block from built CSS. It sets every `--tw-*` property on every element for
 * browsers without `@property` (Safari < 16.4, Firefox < 128); every browser
 * the site targets registers them with the `@property` rules Tailwind also
 * emits, so the block is dead weight on every page.
 */

/** Removes each balanced `@layer properties{...}` block (minified or not). */
export function stripPropertiesLayer(css) {
  let out = css;
  let at;
  while ((at = out.search(/@layer properties\s*\{/)) !== -1) {
    let depth = 0;
    let end = out.indexOf('{', at);
    for (; end < out.length; end++) {
      if (out[end] === '{') depth++;
      else if (out[end] === '}' && --depth === 0) break;
    }
    out = out.slice(0, at) + out.slice(end + 1);
  }
  return out;
}

/**
 * Astro integration: the same strip on the built HTML, for the stylesheet
 * Astro inlines into each page (`build.inlineStylesheets`), which Tailwind
 * finishes after the Vite hooks below have run.
 */
export function stripCssPolyfillsFromPages() {
  return {
    name: 'manhole:strip-css-polyfills-pages',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const { readdir, readFile, writeFile } = await import('node:fs/promises');
        const { fileURLToPath } = await import('node:url');
        const root = fileURLToPath(dir);
        let changed = 0;
        for (const entry of await readdir(root, { recursive: true })) {
          if (!entry.endsWith('.html')) continue;
          const file = `${root}/${entry}`;
          const html = await readFile(file, 'utf8');
          const stripped = stripPropertiesLayer(html);
          if (stripped !== html) {
            await writeFile(file, stripped);
            changed++;
          }
        }
        logger.info(`Removed Tailwind's @property fallback from ${changed} pages.`);
      },
    },
  };
}

export default function stripCssPolyfills() {
  return {
    name: 'manhole:strip-css-polyfills',
    apply: 'build',
    enforce: 'post',
    // On each stylesheet as it's transformed (after Tailwind), so CSS that
    // Astro inlines into pages is covered as well as emitted files.
    transform(code, id) {
      if (!/\.css($|\?)/.test(id) && !/[?&]lang\.css/.test(id)) return null;
      const stripped = stripPropertiesLayer(code);
      return stripped === code ? null : { code: stripped, map: null };
    },
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type === 'asset' && asset.fileName.endsWith('.css') && typeof asset.source === 'string') {
          asset.source = stripPropertiesLayer(asset.source);
        }
      }
    },
  };
}
