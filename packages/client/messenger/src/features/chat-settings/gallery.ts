import { ROW_PREVIEW_CHARS } from "../../limits";
import { dayLabel } from "../chats/format";
import { joined, listState, type ListState, type TextRow } from "./rows";
import { previewOf } from "./text";
import type {
  GalleryCounts,
  GalleryItem,
  GalleryTab,
  ReadGalleryResponse,
} from "@common/contracts/native/gallery";

/** The gallery's shelves, in the order its control lists them. */
export const GALLERY_TABS: readonly GalleryTab[] = ["media", "links", "docs"];

const TITLES: Record<GalleryTab, string> = {
  media: "Media",
  links: "Links",
  docs: "Docs",
};

/** A shelf's title in the control; the count follows once it is known. */
export function tabTitle(
  tab: GalleryTab,
  counts: r<GalleryCounts> | null,
): string {
  return counts === null
    ? TITLES[tab]
    : `${TITLES[tab]} ${String(counts[tab])}`;
}

/** The messages of the loaded pages, newest first. */
function galleryItems(
  pages: readonly r<ReadGalleryResponse>[],
): readonly r<GalleryItem>[] {
  return pages.flatMap((page: r<ReadGalleryResponse>) => page.items);
}

/** What a shelf's read has, as far as it goes: the parts of an infinite query `shelfOf` reads. */
type ShelfRead = {
  readonly isPending: boolean;
  readonly isPlaceholderData: boolean;
  readonly isError: boolean;
  readonly data:
    { readonly pages: readonly r<ReadGalleryResponse>[] } | undefined;
};

/**
 * The messages of a shelf and what it is doing. The shelf read a moment ago is
 * kept as placeholder while another is read (so the counts do not flicker), but
 * its messages are another shelf's: a shelf waiting on its own read has none.
 */
export function shelfOf(read: r<ShelfRead>): {
  items: readonly r<GalleryItem>[];
  state: ListState;
} {
  const items = read.isPlaceholderData
    ? []
    : galleryItems(read.data?.pages ?? []);
  return {
    items,
    state: listState(
      {
        isPending: read.isPending || read.isPlaceholderData,
        isError: read.isError,
      },
      items.length,
    ),
  };
}

/** The size of the three shelves as the newest read of them says; null before any read. */
export function galleryCounts(
  pages: readonly r<ReadGalleryResponse>[] | undefined,
): r<GalleryCounts> | null {
  return pages?.[0]?.counts ?? null;
}

/** How many photos, videos, links and files the chat has together. */
export function galleryTotal(counts: r<GalleryCounts>): number {
  return counts.media + counts.links + counts.docs;
}

const KILOBYTE = 1024;
const MEGABYTE = 1024 * KILOBYTE;

/** A file's size the way a file list writes it: "12 KB", "3.4 MB". */
function sizeText(bytes: number): string {
  if (bytes < KILOBYTE) return `${String(bytes)} B`;
  if (bytes < MEGABYTE) return `${String(Math.round(bytes / KILOBYTE))} KB`;
  return `${(bytes / MEGABYTE).toFixed(1)} MB`;
}

/** A file row's second line: its size when the source said it, else nothing. */
function fileSizeLine(item: r<GalleryItem>): string | undefined {
  const size = item.event.mediaSize;
  return size === null ? undefined : sizeText(size);
}

/** A file row's title: its name as the source gave it, else "File". */
function fileTitle(item: r<GalleryItem>): string {
  return item.event.mediaName ?? "File";
}

/** A video's tile label: "Video", with its length when the source gave it. */
export function videoLabel(durationMs: number | null): string {
  if (durationMs === null) return "Video";
  const seconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(seconds / 60);
  return `Video ${String(minutes)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The key of a gallery message: the message and the part of it the shelf shows. */
function keyOf(item: r<GalleryItem>): string {
  return `${item.event.messageId}:${item.event.partId}`;
}

/**
 * One message of the Docs shelf as a row: its name as the source gave it, then
 * its size and the day it was sent. Files are named, not opened: the row is
 * information.
 */
export function fileRowOf(item: r<GalleryItem>, now: number): TextRow {
  const title = fileTitle(item);
  const detail = [
    fileSizeLine(item),
    dayLabel(item.event.sentAt, now),
  ] as const;
  return {
    key: keyOf(item),
    title,
    subtitle: joined(detail, " · ") || undefined,
    label: joined([title, ...detail], ", "),
    link: undefined,
  };
}

/**
 * One message of the Links shelf as a row: its first link, which opens, over
 * the message's own words and the day it was sent. A message whose edit took
 * the link out shows as words, with nothing to open.
 */
export function linkRowOf(item: r<GalleryItem>, now: number): TextRow {
  const link = item.links[0];
  const day = dayLabel(item.event.sentAt, now);
  const words = previewOf(item.event.text.trim(), ROW_PREVIEW_CHARS);
  if (link === undefined)
    return {
      key: keyOf(item),
      title: words,
      subtitle: day === "" ? undefined : day,
      label: joined([words, day], ", "),
      link: undefined,
    };
  return {
    key: keyOf(item),
    title: link,
    subtitle: joined([words, day], " · ") || undefined,
    label: joined([link, day], ", "),
    link,
  };
}

/** The address a link row opens: a bare `www.` address gets its scheme. */
export function linkAddress(url: string): string {
  return /^www\./iu.test(url) ? `https://${url}` : url;
}
