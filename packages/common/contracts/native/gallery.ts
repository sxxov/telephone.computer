import { type } from "arktype";
import { NATIVE_GALLERY_LINKS_PER_MESSAGE, NATIVE_PAGE_MAX } from "../limits";
import { ChatKey } from "../primitives";
import { LocalSequence, NativeConnection, TimelineEvent } from "./read-model";

// A chat's gallery (M14): its photos and videos, messages with links, and
// files, read from the local read model.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/** The three shelves of a gallery. */
export const GalleryTab = type("'media' | 'links' | 'docs'");
export type GalleryTab = typeof GalleryTab.infer;

/**
 * One page of one shelf, newest first, and the size of all three. `media` is
 * photos and videos (voice notes and stickers are not on a shelf), `links`
 * is every message with a web address, `docs` is files. The page names its
 * messages whole; a photo's or file's `media` handle is read as any other
 * (`readMedia`), which is its thumbnail.
 */
export const ReadGalleryRequest = type({
  "+": "reject",
  ...NativeConnection,
  chatKey: ChatKey,
  tab: GalleryTab,
  "beforeSeq?": LocalSequence,
  limit: type("number.integer").atLeast(1).atMost(NATIVE_PAGE_MAX),
});
export type ReadGalleryRequest = typeof ReadGalleryRequest.infer;

export const GalleryItem = type({
  event: TimelineEvent,
  /** The web addresses of a message of the links shelf, in order; empty on the others. */
  links: type("string")
    .atMostLength(2048)
    .array()
    .atMostLength(NATIVE_GALLERY_LINKS_PER_MESSAGE),
});
export type GalleryItem = typeof GalleryItem.infer;

export const GalleryCounts = type({ media: Count, links: Count, docs: Count });
export type GalleryCounts = typeof GalleryCounts.infer;

export const ReadGalleryResponse = type({
  counts: GalleryCounts,
  items: GalleryItem.array().atMostLength(NATIVE_PAGE_MAX),
  nextBeforeSeq: LocalSequence.or("null"),
});
export type ReadGalleryResponse = typeof ReadGalleryResponse.infer;
