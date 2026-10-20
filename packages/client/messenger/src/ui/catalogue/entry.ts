import type { CatalogueFrame, CataloguePage } from "./types";

/** One registry entry, so a folder's registry reads as a list of pages. */
export function entry(
  slug: string,
  title: string,
  covers: readonly string[],
  Content: CataloguePage["Content"],
  frame?: CatalogueFrame,
): CataloguePage {
  return {
    slug,
    title,
    covers,
    Content,
    ...(frame === undefined ? {} : { frame }),
  };
}
