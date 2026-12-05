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
