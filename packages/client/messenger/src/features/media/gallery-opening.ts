import type { GalleryItem } from "@common/contracts/native/gallery";
import type { TimelineEvent } from "@common/contracts/native/read-model";

/** The two places a gallery tile can open, which the screen supplies. */
export type Openers = {
  /** The photo viewer, for the photo with this media handle. */
  viewPhoto: (handle: string) => void;
  /** The system's viewer, for the message's file. */
  openAttachment: (event: r<TimelineEvent>) => void;
};

/**
 * What a tap on a tile of the gallery's Media shelf does. A photo opens the
 * photo viewer. A video (or any other attachment) opens in the system's
 * viewer, as it does in the conversation, because the photo viewer shows
 * pictures and the phone's Quick Look and chooser play the rest. A message
 * whose file is gone opens nothing.
 */
export function openGalleryItem(
  item: r<GalleryItem>,
  openers: r<Openers>,
): void {
  const { media, mediaKind, removed } = item.event;
  if (media === null || removed) return;
  if (mediaKind === "image") openers.viewPhoto(media);
  else openers.openAttachment(item.event);
}
