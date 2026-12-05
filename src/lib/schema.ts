/**
 * schema.org JSON-LD for the gallery. Every page links its nodes to one
 * WebSite and one publisher by `@id`, so search engines and AI answer engines
 * can tie a cover to the site, its place and its country.
 */
import { catalogueNumber, type CatalogueItem, type LocationEntry } from './content';

export const SITE_URL = 'https://manhole.gallery';
export const SITE_NAME = 'Manhole Gallery';
const WEBSITE_ID = `${SITE_URL}/#website`;
const PUBLISHER_ID = `${SITE_URL}/#publisher`;

export const absolute = (path: string) => new URL(path, SITE_URL).href;

const publisher = {
  '@type': 'Person',
  '@id': PUBLISHER_ID,
  name: 'Callum Bonnyman',
  url: 'https://wrux.com',
  sameAs: ['https://github.com/wrux'],
};

/** The site and its publisher: on the homepage, referenced by `@id` everywhere else. */
export function siteSchema() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': WEBSITE_ID,
        url: `${SITE_URL}/`,
        name: SITE_NAME,
        alternateName: 'The Pavement Chronicles',
        description:
          'An international visual archive of manhole covers, photographed where they lie and catalogued one by one.',
        inLanguage: 'en-GB',
        publisher: { '@id': PUBLISHER_ID },
      },
      publisher,
    ],
  };
}

export function breadcrumbs(trail: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: SITE_NAME, path: '/' }, ...trail].map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: absolute(crumb.path),
    })),
  };
}

/** Where a cover lies: its city (or cities) within its country. */
export function place(country: LocationEntry | undefined, cities: LocationEntry[]) {
  if (!country && cities.length === 0) return undefined;
  const countryCode = country?.data.country_code as string | undefined;
  const address = {
    '@type': 'PostalAddress',
    ...(cities.length > 0 && { addressLocality: cities.map((c) => c.data.name).join(', ') }),
    ...(countryCode && { addressCountry: countryCode }),
  };
  return {
    '@type': 'Place',
    name: [...cities.map((c) => c.data.name), country?.data.name].filter(Boolean).join(', '),
    address,
    ...(country && { containedInPlace: { '@type': 'Country', name: country.data.name, url: absolute(`/country/${country.id}`) } }),
  };
}

/** A page listing covers (homepage grid, country, catalogue), in catalogue order. */
export function coverList({
  name,
  description,
  path,
  items,
  about,
}: {
  name: string;
  description: string;
  path: string;
  items: CatalogueItem[];
  about?: object;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': absolute(path),
    url: absolute(path),
    name,
    description,
    inLanguage: 'en-GB',
    isPartOf: { '@id': WEBSITE_ID },
    ...(about && { about }),
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: items.length,
      itemListElement: items.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: absolute(`/post/${item.post.id}`),
        name: `${catalogueNumber(item.number)} ${item.post.data.title}`,
      })),
    },
  };
}

export const references = { website: WEBSITE_ID, publisher: PUBLISHER_ID };
