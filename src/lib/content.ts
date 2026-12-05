import { getEmDashCollection, getEmDashEntry, type ContentEntry } from 'emdash';
import type { Location, Post } from '../../emdash-env';

export type PostEntry = ContentEntry<Post>;
export type LocationEntry = ContentEntry<Location>;

const PAGE_SIZE = 100;

/** Latest published posts for gallery grids, newest first. Omit `limit` for every post. */
export async function getPostTeasers(limit?: number): Promise<PostEntry[]> {
  const posts: PostEntry[] = [];
  let cursor: string | undefined;

  do {
    const { entries, nextCursor, error } = await getEmDashCollection('posts', {
      status: 'published',
      orderBy: { published_at: 'desc', created_at: 'desc' },
      limit: limit ? Math.min(limit - posts.length, PAGE_SIZE) : PAGE_SIZE,
      cursor,
    });
    if (error) throw error;
    posts.push(...entries);
    cursor = nextCursor;
  } while (cursor && (!limit || posts.length < limit));

  return posts;
}

/** A single post with its locations and up to six other posts. */
export async function getPost(slug: string) {
  const { entry: post, error } = await getEmDashEntry('posts', slug, {
    references: { locations: true },
  });
  if (error) throw error;
  if (!post) return null;

  const locations = post.references?.locations.entries ?? [];
  const morePosts = (await getPostTeasers(7))
    .filter((p) => p.data.id !== post.data.id)
    .slice(0, 6);

  return {
    post,
    locations,
    country: locations.find((l) => l.data.kind === 'country'),
    morePosts,
  };
}

/** A country with every post tagged with it, newest first. */
export async function getCountry(slug: string) {
  const { entry: country, error } = await getEmDashEntry('locations', slug, {
    references: { posts: { limit: PAGE_SIZE } },
  });
  if (error) throw error;
  if (!country || country.data.kind !== 'country') return null;

  // The child end of a relation comes back unordered.
  const posts = [...(country.references?.posts.entries ?? [])].sort(
    (a, b) => postDate(b) - postDate(a),
  );
  return { country, posts };
}

/** Countries for the site navigation, alphabetical. */
export async function getCountryList(): Promise<LocationEntry[]> {
  const { entries, error } = await getEmDashCollection('locations', {
    status: 'published',
    where: { kind: 'country' },
    limit: PAGE_SIZE,
  });
  if (error) throw error;
  return [...entries].sort((a, b) => a.data.name.localeCompare(b.data.name));
}

function postDate(entry: PostEntry) {
  return (entry.data.publishedAt ?? entry.data.createdAt).getTime();
}
