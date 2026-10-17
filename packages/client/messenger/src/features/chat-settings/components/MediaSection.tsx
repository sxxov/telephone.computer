import { useRouter } from "expo-router";
import { useWindowDimensions, View } from "react-native";
import { GALLERY_STRIP } from "../../../limits";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ConversationTarget } from "../../conversation/api";
import { galleryRoute } from "../../conversation/routes";
import { useGallery } from "../api";
import { galleryCounts, galleryTotal } from "../gallery";
import { MediaGroup } from "./MediaGroup";
import { Thumbnail } from "./Thumbnail";

/**
 * The chat's media, links and docs: the size of its three shelves and a strip
 * of its newest photos. A chat with none shows nothing, and so does one whose
 * shelves have not been read.
 */
export function MediaSection(props: r<{ target: ConversationTarget }>) {
  const router = useRouter();
  const theme = useTheme();
  const window = useWindowDimensions();
  const { target } = props;
  const gallery = useGallery(target, "media", GALLERY_STRIP);
  const counts = galleryCounts(gallery.data?.pages);
  if (counts === null || galleryTotal(counts) === 0) return null;
  const first = gallery.data?.pages[0]?.items ?? [];
  // The strip spans the screen inside the list's margins, four tiles with gaps.
  const size =
    (window.width - 2 * theme.space.lg - (GALLERY_STRIP - 1) * theme.space.sm) /
    GALLERY_STRIP;
  return (
    <MediaGroup
      value={String(galleryTotal(counts))}
      strip={
        first.length === 0
          ? null
          : first.map((item) => (
              <View key={`${item.event.messageId}:${item.event.partId}`}>
                <Thumbnail
                  connection={target.connection}
                  event={item.event}
                  size={size}
                />
              </View>
            ))
      }
      onOpen={() =>
        router.push(
          galleryRoute({
            chatKey: target.chatKey,
            network: target.connection.network,
          }),
        )
      }
    />
  );
}
