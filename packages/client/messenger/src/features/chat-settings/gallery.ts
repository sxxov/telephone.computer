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
export function galleryItems(
  pages: readonly r<ReadGalleryResponse>[],
): readonly r<GalleryItem>[] {
  return pages.flatMap((page: r<ReadGalleryResponse>) => page.items);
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
export function fileSizeLine(item: r<GalleryItem>): string | undefined {
  const size = item.event.mediaSize;
  return size === null ? undefined : sizeText(size);
}

/** A file row's title: its name as the source gave it, else "File". */
export function fileTitle(item: r<GalleryItem>): string {
  return item.event.mediaName ?? "File";
}

/** A video's tile label: "Video", with its length when the source gave it. */
export function videoLabel(durationMs: number | null): string {
  if (durationMs === null) return "Video";
  const seconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(seconds / 60);
  return `Video ${String(minutes)}:${String(seconds % 60).padStart(2, "0")}`;
}
