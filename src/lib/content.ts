import { getEmDashCollection, getEmDashEntry, type ContentEntry } from 'emdash';
import type { Location, Post } from '../../emdash-env';

export type PostEntry = ContentEntry<Post>;
export type LocationEntry = ContentEntry<Location>;

/** A post as the gallery presents it: its catalogue number and where it was found. */
export type CatalogueItem = {
  post: PostEntry;
  /** Catalogue number, counting from the oldest post (No.001). */
  number: number;
  country?: LocationEntry;
  cities: LocationEntry[];
};

export type CountryIndexEntry = {
  country: LocationEntry;
  items: CatalogueItem[];
  cities: LocationEntry[];
};

export type Catalogue = {
  /** Every published post, newest first. */
  items: CatalogueItem[];
  /** Countries with at least one post, alphabetical. */
  countries: CountryIndexEntry[];
  bySlug: Map<string, CatalogueItem>;
};

const PAGE_SIZE = 100;

/** Every published post, newest first. */
async function getPosts(): Promise<PostEntry[]> {
  const posts: PostEntry[] = [];
  let cursor: string | undefined;

  do {
    const { entries, nextCursor, error } = await getEmDashCollection('posts', {
      status: 'published',
      orderBy: { published_at: 'desc', created_at: 'desc' },
      limit: PAGE_SIZE,
      cursor,
    });
    if (error) throw error;
    posts.push(...entries);
    cursor = nextCursor;
  } while (cursor);

  return posts;
}

async function getLocations(): Promise<LocationEntry[]> {
  const locations: LocationEntry[] = [];
  let cursor: string | undefined;
  do {
    const { entries, nextCursor, error } = await getEmDashCollection('locations', {
      status: 'published',
      limit: PAGE_SIZE,
      cursor,
    });
    if (error) throw error;
    locations.push(...entries);
    cursor = nextCursor;
  } while (cursor);
  return locations;
}

// One catalogue per request: the layout and the page both read it.
const catalogueCache = new WeakMap<object, Promise<Catalogue>>();

/**
 * Every post with its catalogue number, country and cities, plus the country
 * index. Pass `Astro.locals` so the layout and page share one load.
 */
export function getCatalogue(locals: object): Promise<Catalogue> {
  let catalogue = catalogueCache.get(locals);
  if (!catalogue) {
    catalogue = loadCatalogue();
    catalogueCache.set(locals, catalogue);
    // Don't keep a failed load for the rest of the request.
    catalogue.catch(() => catalogueCache.delete(locals));
  }
  return catalogue;
}

async function loadCatalogue(): Promise<Catalogue> {
  const [posts, locations] = await Promise.all([getPosts(), getLocations()]);

  // The post ↔ location relation is read from the location end: one query per
  // location rather than one per post.
  const withPosts = await Promise.all(
    locations.map(async (location) => {
      const { entry, error } = await getEmDashEntry('locations', location.id, {
        references: { posts: { limit: PAGE_SIZE } },
      });
      if (error) throw error;
      return { location, postIds: (entry?.references?.posts.entries ?? []).map((p) => p.data.id) };
    }),
  );

  const locationsByPost = new Map<string, LocationEntry[]>();
  for (const { location, postIds } of withPosts) {
    for (const postId of postIds) {
      const list = locationsByPost.get(postId) ?? [];
      list.push(location);
      locationsByPost.set(postId, list);
    }
  }

  const items: CatalogueItem[] = posts.map((post, index) => {
    const found = locationsByPost.get(post.data.id) ?? [];
    return {
      post,
      number: posts.length - index,
      country: found.find((l) => l.data.kind === 'country'),
      cities: found
        .filter((l) => l.data.kind === 'city')
        .sort((a, b) => a.data.name.localeCompare(b.data.name)),
    };
  });

  const countries: CountryIndexEntry[] = locations
    .filter((l) => l.data.kind === 'country')
    .map((country) => {
      const countryItems = items.filter((item) => item.country?.data.id === country.data.id);
      const cities = new Map<string, LocationEntry>();
      countryItems.forEach((item) => item.cities.forEach((c) => cities.set(c.data.id, c)));
      return {
        country,
        items: countryItems,
        cities: [...cities.values()].sort((a, b) => a.data.name.localeCompare(b.data.name)),
      };
    })
    .filter((entry) => entry.items.length > 0)
    .sort((a, b) => a.country.data.name.localeCompare(b.country.data.name));

  return {
    items,
    countries,
    bySlug: new Map(items.map((item) => [item.post.id, item])),
  };
}

/**
 * Cache key for `getStaticPaths`, which runs without request locals: every
 * route's paths share one catalogue load per build.
 */
export const buildLocals = {};

/** A single post with its locations, neighbours in the catalogue and related posts. */
export async function getPost(slug: string, locals: object) {
  const [{ entry: post, error }, catalogue] = await Promise.all([
    getEmDashEntry('posts', slug, { references: { locations: true } }),
    getCatalogue(locals),
  ]);
  if (error) throw error;
  if (!post) return null;

  const locations = post.references?.locations.entries ?? [];
  const country = locations.find((l) => l.data.kind === 'country');
  const cities = locations.filter((l) => l.data.kind === 'city');
  const index = catalogue.items.findIndex((item) => item.post.data.id === post.data.id);
  const item = catalogue.items[index];

  // Drafts previewed by editors aren't in the published catalogue.
  const newer = index > 0 ? catalogue.items[index - 1] : undefined;
  const older = index >= 0 ? catalogue.items[index + 1] : undefined;

  const others = catalogue.items.filter((i) => i.post.data.id !== post.data.id);
  const sameCountry = country ? others.filter((i) => i.country?.data.id === country.data.id) : [];
  const related = [...sameCountry, ...others.filter((i) => !sameCountry.includes(i))].slice(0, 6);

  return {
    post,
    number: item?.number,
    total: catalogue.items.length,
    country,
    cities,
    newer,
    older,
    related,
    relatedFromCountry: sameCountry.length >= 3,
  };
}

/** A country with every post tagged with it, newest first. */
export async function getCountry(slug: string, locals: object) {
  const [{ entry: country, error }, catalogue] = await Promise.all([
    getEmDashEntry('locations', slug),
    getCatalogue(locals),
  ]);
  if (error) throw error;
  if (!country || country.data.kind !== 'country') return null;

  const entry = catalogue.countries.find((c) => c.country.data.id === country.data.id);
  return {
    country,
    items: entry?.items ?? [],
    cities: entry?.cities ?? [],
    otherCountries: catalogue.countries.filter((c) => c.country.data.id !== country.data.id),
  };
}

/** "Kamakura, Japan" style place line for a catalogue item. */
export function placeName(item: Pick<CatalogueItem, 'country' | 'cities'>): string {
  return [...item.cities.map((c) => c.data.name), item.country?.data.name].filter(Boolean).join(', ');
}

export function catalogueNumber(number: number | undefined): string {
  return number ? `No.${String(number).padStart(4, '0')}` : '';
}
