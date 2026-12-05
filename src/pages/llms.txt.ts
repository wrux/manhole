/**
 * llms.txt (https://llmstxt.org): a plain-text map of the gallery for AI
 * answer engines: what it is, its countries, and every cover with its place.
 */
import type { APIRoute } from 'astro';
import { catalogueNumber, getCatalogue, placeName } from '~/lib/content';
import { absolute } from '~/lib/schema';

export const GET: APIRoute = async ({ locals }) => {
  const { items, countries } = await getCatalogue(locals);

  const lines = [
    '# Manhole Gallery',
    '',
    `> The Pavement Chronicles: an international visual archive of ${items.length} manhole covers from ${countries.length} countries, photographed where they lie and catalogued one by one by Callum Bonnyman.`,
    '',
    'Each cover has its own page with a photograph, a catalogue number, its city and country, and the story behind its design.',
    '',
    '## Pages',
    '',
    `- [The gallery](${absolute('/')}): every cover, newest first`,
    `- [The catalogue](${absolute('/catalogue')}): every cover in a numbered table`,
    '',
    '## Countries',
    '',
    ...countries.map(
      ({ country, items: countryItems, cities }) =>
        `- [${country.data.name}](${absolute(`/country/${country.id}`)}): ${countryItems.length} ${
          countryItems.length === 1 ? 'cover' : 'covers'
        }${cities.length ? ` from ${cities.map((c) => c.data.name).join(', ')}` : ''}`,
    ),
    '',
    '## Covers',
    '',
    ...items.map((item) => {
      const place = placeName(item);
      return `- [${catalogueNumber(item.number)} ${item.post.data.title}](${absolute(`/post/${item.post.id}`)})${
        place ? `: ${place}` : ''
      }`;
    }),
    '',
  ];

  return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
