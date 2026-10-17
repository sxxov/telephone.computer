import type { LocalConnection } from "@common/contracts/connector";
import type { GalleryItem } from "@common/contracts/native/gallery";
import { useRouter } from "expo-router";
import { useAttachmentOpener } from "./attachment-opener";
import { openGalleryItem } from "./gallery-opening";
import { mediaViewerRoute } from "./routes";

/** The tap handler of the Media shelf's grid: photos to their viewer route, videos to the system's viewer. */
export function useGalleryOpen(
  connection: r<LocalConnection>,
): (item: r<GalleryItem>) => void {
  const router = useRouter();
  const opener = useAttachmentOpener(connection);
  return (item: r<GalleryItem>) =>
    openGalleryItem(item, {
      viewPhoto: (handle: string) =>
        router.push(mediaViewerRoute(connection.network, handle)),
      openAttachment: opener.open,
    });
}
