import { useRouter } from "expo-router";
import { View } from "react-native";
import { GALLERY_STRIP } from "../../../limits";
import { useTheme } from "../../../ui/theme/useTheme";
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
  const theme = useTheme();
  const { target } = props;
  const gallery = useGallery(target, "media", GALLERY_STRIP);
  const counts = galleryCounts(gallery.data?.pages);
  if (counts === null || galleryTotal(counts) === 0) return null;
  const first = gallery.data?.pages[0]?.items ?? [];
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
      strip={
        first.length === 0 ? null : (
          // Four equal slots across the row, an empty one for each photo the chat lacks.
          <View
            style={{
              flexDirection: "row",
              gap: theme.space.sm,
              paddingVertical: theme.space.sm,
            }}
          >
            {first.map((item) => (
              <Thumbnail
                key={`${item.event.messageId}:${item.event.partId}`}
                connection={target.connection}
                event={item.event}
                onPress={open}
              />
            ))}
            {Array.from(
              { length: Math.max(0, GALLERY_STRIP - first.length) },
              (_, slot) => (
                <View key={`empty-${String(slot)}`} style={{ flex: 1 }} />
              ),
            )}
          </View>
        )
      }
      onOpen={open}
    />
  );
}
