/**
 * The pages EmDash's own sitemaps leave out: the homepage, the catalogue and
 * each country (locations aren't in EmDash's sitemaps, as cities have no
 * page). Covers are in /sitemap-posts.xml. Both are listed in robots.txt.
 */
import type { APIRoute } from 'astro';
import { getCatalogue } from '~/lib/content';
import { absolute } from '~/lib/schema';

export const GET: APIRoute = async ({ locals }) => {
  const { items, countries } = await getCatalogue(locals);
  const latest = (list: typeof items) =>
    list.reduce<Date | undefined>((max, { post }) => {
      const date = post.data.updatedAt;
      return !max || date > max ? date : max;
    }, undefined);

  const urls = [
    { path: '/', lastmod: latest(items) },
    { path: '/catalogue', lastmod: latest(items) },
    ...countries.map(({ country, items: countryItems }) => ({
      path: `/country/${country.id}`,
      lastmod: latest(countryItems),
    })),
  ];

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(
      ({ path, lastmod }) =>
        `  <url><loc>${absolute(path)}</loc>${lastmod ? `<lastmod>${lastmod.toISOString()}</lastmod>` : ''}</url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');

  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
