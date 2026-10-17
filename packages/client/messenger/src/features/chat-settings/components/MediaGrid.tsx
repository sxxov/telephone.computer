import type { GalleryItem } from "@common/contracts/native/gallery";
import { FlashList } from "@shopify/flash-list";
import { View, useWindowDimensions } from "react-native";
import type { ConversationTarget } from "../../conversation/api";
import { Thumbnail } from "./Thumbnail";

/** Three photos to a row, two points apart. */
const MEDIA_COLUMNS = 3;
const MEDIA_GAP = 2;

export type MediaGridProps = {
  target: ConversationTarget;
  items: readonly r<GalleryItem>[];
  /** The next page of the shelf; null when the last page is in. */
  onEnd: (() => void) | null;
  /**
   * What a tapped tile does: opens the photo (or video) in a viewer. Every
   * tile answers a touch with press feedback; a shelf given none opens nothing.
   */
  onOpen?: (item: r<GalleryItem>) => void;
};

/**
 * The Media shelf: a grid of the chat's photos and videos, newest first, three
 * to a row, drawn as it scrolls and read a page at a time.
 */
export function MediaGrid(props: r<MediaGridProps>) {
  const window = useWindowDimensions();
  const size = (window.width - (MEDIA_COLUMNS - 1) * MEDIA_GAP) / MEDIA_COLUMNS;
  const { onOpen } = props;
  return (
    <FlashList
      data={props.items}
      numColumns={MEDIA_COLUMNS}
      keyExtractor={(item: r<GalleryItem>) =>
        `${item.event.messageId}:${item.event.partId}`
      }
      renderItem={({ item }) => (
        <View style={{ padding: MEDIA_GAP / 2 }}>
          <Thumbnail
            connection={props.target.connection}
            event={item.event}
            size={size - MEDIA_GAP}
            {...(onOpen === undefined ? {} : { onPress: () => onOpen(item) })}
          />
        </View>
      )}
      onEndReached={props.onEnd ?? undefined}
      onEndReachedThreshold={1}
    />
  );
}
