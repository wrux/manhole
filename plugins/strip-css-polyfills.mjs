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

export default function stripCssPolyfills() {
  return {
    name: 'manhole:strip-css-polyfills',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const asset of Object.values(bundle)) {
        if (asset.type === 'asset' && asset.fileName.endsWith('.css') && typeof asset.source === 'string') {
          asset.source = stripPropertiesLayer(asset.source);
        }
      }
    },
  };
}
