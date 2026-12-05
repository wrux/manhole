import { getImage } from 'astro:assets';
import type { PostEntry } from './content';

type MainImage = PostEntry['data']['main_image'];

type AstroLike = {
  url: URL;
  locals: App.Locals;
};

/** The stored original's URL for a media value, as EmDash serves it. */
export function mediaUrl(image: MainImage, astro: AstroLike): string {
  const storageKey = image?.meta?.storageKey as string | undefined;
  return (
    image?.src ||
    (storageKey && astro.locals.emdash?.getPublicMediaUrl?.(storageKey)) ||
    `/_emdash/api/media/file/${storageKey ?? image?.id}`
  );
}

/**
 * A square WebP thumbnail URL from Astro's image service, for places that
 * can't use <Image> (the WebGL street's texture atlas). Falls back to the
 * original when the service can't transform it.
 */
export async function thumbnailUrl(image: MainImage, size: number, astro: AstroLike): Promise<string> {
  const src = mediaUrl(image, astro);
  try {
    const absolute = new URL(src, astro.url.origin).href;
    const result = await getImage({ src: absolute, width: size, height: size, format: 'webp', fit: 'cover' });
    return result.src;
  } catch {
    return src;
  }
}
