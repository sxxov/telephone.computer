import type { GalleryItem } from "@common/contracts/native/gallery";
import { useRouter } from "expo-router";
import { GALLERY_STRIP } from "../../../limits";
import type { ConversationTarget } from "../../conversation/api";
import { galleryRoute } from "../../conversation/routes";
import { useGallery } from "../api";
import { galleryCounts, galleryTotal } from "../gallery";
import { MediaView } from "./MediaView";
import { Thumbnail } from "./Thumbnail";

/**
 * The chat's media, links and docs: the size of its three shelves and a strip
 * of its newest photos, each of which opens the gallery. A chat with none
 * shows nothing, and so does one whose shelves have not been read.
 */
export function MediaSection(props: r<{ target: ConversationTarget }>) {
  const router = useRouter();
  const { target } = props;
  const gallery = useGallery(target, "media", GALLERY_STRIP);
  const counts = galleryCounts(gallery.pages);
  if (counts === null || galleryTotal(counts) === 0) return null;
  const first = gallery.pages[0]?.items ?? [];
  const open = () =>
    router.push(
      galleryRoute({
        chatKey: target.chatKey,
        network: target.connection.network,
      }),
    );
  return (
    <MediaView
      value={String(galleryTotal(counts))}
      tiles={first.map((item: r<GalleryItem>) => (
        <Thumbnail
          key={`${item.event.messageId}:${item.event.partId}`}
          connection={target.connection}
          event={item.event}
          onPress={open}
        />
      ))}
      onOpen={open}
    />
  );
}
