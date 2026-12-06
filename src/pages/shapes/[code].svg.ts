/**
 * Country outlines as static SVG files (/shapes/JP.svg), one per country with
 * covers. CountryShape draws them as a CSS mask, so pages don't inline the
 * paths and the browser only fetches an outline when it is shown.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import getCountryShape, { type countryIDs } from '~/lib/countries';
import { buildLocals, getCatalogue } from '~/lib/content';

export const getStaticPaths = (async () => {
  const { countries } = await getCatalogue(buildLocals);
  return countries
    .map(({ country }) => String(country.data.country_code ?? '').toUpperCase())
    .filter((code) => getCountryShape(code as countryIDs))
    .map((code) => ({ params: { code } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params }) => {
  const shape = getCountryShape(params.code as countryIDs);
  if (!shape) return new Response(null, { status: 404 });
  return new Response(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${shape.viewBox}"><path d="${shape.shape}"/></svg>`,
    { headers: { 'Content-Type': 'image/svg+xml' } },
  );
};
