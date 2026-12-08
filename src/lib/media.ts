import { blurhashToDataUri } from '@unpic/placeholder';
import type { PostEntry } from './content';

type MainImage = PostEntry['data']['main_image'];

type AstroLike = {
  url: URL;
  locals: App.Locals;
};

/**
 * Inline style for a photo's frame while the photo loads (LQIP): the blurhash
 * as a tiny blurred image for photos seen on load (`blur`, ~375 bytes of
 * base64), otherwise just the photo's average colour (~25 bytes), so a long
 * grid doesn't bloat the HTML. Values come from the media, filled in on
 * upload or by scripts/backfill-placeholders.mjs.
 *
 * Rendered here rather than by EmDash's Image (pass `placeholder={false}`):
 * its blurhash style, from @unpic/placeholder 0.1.2, is `background: url() cover`,
 * which browsers reject.
 */
export function placeholderStyle(image: MainImage, { blur = false } = {}): string | undefined {
  const { blurhash, dominantColor } = (image ?? {}) as { blurhash?: string; dominantColor?: string };
  if (blur && blurhash) return `background: url("${blurhashToDataUri(blurhash)}") center / cover`;
  if (dominantColor) return `background: ${dominantColor}`;
  return undefined;
}

/** The stored original's URL for a media value, as EmDash serves it. */
export function mediaUrl(image: MainImage, astro: AstroLike): string {
  const storageKey = image?.meta?.storageKey as string | undefined;
  return (
    image?.src ||
    (storageKey && astro.locals.emdash?.getPublicMediaUrl?.(storageKey)) ||
    `/_emdash/api/media/file/${storageKey ?? image?.id}`
  );
}
