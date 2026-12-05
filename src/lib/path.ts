/**
 * The public path of the page being rendered. Pages are prerendered as flat
 * files (`build.format: 'file'`), so at build time `Astro.url.pathname` is
 * `/post/x.html` or `/index.html`; the site serves them at `/post/x` and `/`.
 */
export function pagePath(url: URL): string {
  const path = url.pathname.replace(/\.html$/, '').replace(/\/index$/, '/');
  return path === '' ? '/' : path;
}
