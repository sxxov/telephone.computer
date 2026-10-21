import { FlashList } from "@shopify/flash-list";
import type { ReactElement } from "react";
import { useWindowDimensions, View } from "react-native";
import { PATTERN_ROLES } from "../../theme/patterns";

export type MediaGridProps<Item> = {
  items: readonly Item[];
  /** The key that keeps an item's tile as the grid grows. */
  keyOf: (item: r<Item>) => string;
  /** The item's `MediaTile` (or a feature's component that draws one). */
  tile: (item: r<Item>) => ReactElement;
  /** Reads the next page as the end comes near; none while a page is coming or the last is in. */
  onEnd?: () => void;
};

/**
 * A chat's photos and videos as the system's photo grids are (ui.md 3.5):
 * square tiles three to a row, a hairline apart, newest first, drawn as they
 * scroll into view and read a page at a time.
 */
export function MediaGrid<Item>(props: r<MediaGridProps<Item>>) {
  const window = useWindowDimensions();
  const { mediaColumns: columns, mediaGap: gap } = PATTERN_ROLES;
  const side = (window.width - (columns - 1) * gap) / columns;
  // `r<>` of a type parameter is opaque to TypeScript: each item of `r<Item[]>` is an `r<Item>`.
  const items = props.items as readonly r<Item>[];
  return (
    <FlashList
      data={items}
      numColumns={columns}
      keyExtractor={(item: r<Item>) => props.keyOf(item)}
      renderItem={({ item }: r<{ item: unknown }>) => (
        <View style={{ width: side, padding: gap / 2 }}>
          {/* FlashList hands back an item of `data`, an `r<Item>`. */}
          {props.tile(item as r<Item>)}
        </View>
      )}
      onEndReached={props.onEnd}
      onEndReachedThreshold={1}
    />
  );
}
