import { FlashList } from "@shopify/flash-list";
import type { ReactElement } from "react";
import { View, useWindowDimensions } from "react-native";
import { useEndRoom } from "../screens/room";
import { screenMargin } from "../theme/layout";
import { useTheme } from "../theme/useTheme";

export type GroupedListProps<Item> = {
  items: readonly Item[];
  /** The key that keeps an item across renders. */
  keyOf: (item: r<Item>) => string;
  /** What kind of item it is (a header, a row of one kind, a status), so the list reuses like for like. */
  kindOf: (item: r<Item>) => string;
  /** An item: a `ListHeader`, a `Row` or a domain row with its `segment`, a `ListStatus` or a `ListFooter`. */
  renderItem: (item: r<Item>) => ReactElement;
  /** Above the first item, in the screen margins, scrolling with the items: the controls over results. */
  top?: ReactElement;
  /** The person scrolled near the end: read the next page. */
  onEndReached?: () => void;
};

/** How far before its end the list asks for the next page, in screen heights. */
const END_THRESHOLD = 0.5;

/**
 * A long list of groups inside a page or a sheet, virtualised (FlashList):
 * headers, rows in their groups and the notes under them, item by item, so a
 * group of a thousand rows costs only the rows on screen. It starts under the
 * bar (iOS's automatic inset), keeps taps while the keyboard is up and lets
 * it go on a drag, and ends with the room that clears the bottom. What it
 * sits on is its container's: a page's base, or a sheet's.
 */
export function GroupedList<Item>(props: r<GroupedListProps<Item>>) {
  const theme = useTheme();
  const margin = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  ).list;
  const room = useEndRoom();
  return (
    <FlashList
      data={props.items as readonly unknown[]}
      // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`, handed back untouched.
      keyExtractor={(item: unknown) => props.keyOf(item as r<Item>)}
      getItemType={(item: unknown) => props.kindOf(item as r<Item>)}
      renderItem={({ item }: r<{ item: unknown }>) =>
        props.renderItem(item as r<Item>)
      }
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      {...(props.onEndReached === undefined
        ? {}
        : {
            onEndReached: props.onEndReached,
            onEndReachedThreshold: END_THRESHOLD,
          })}
      ListHeaderComponent={
        props.top === undefined ? null : (
          <View
            style={{
              paddingHorizontal: margin,
              paddingTop: theme.layout.item,
              paddingBottom: theme.layout.section,
            }}
          >
            {props.top}
          </View>
        )
      }
      ListFooterComponent={
        <View style={{ paddingBottom: room + theme.layout.section }} />
      }
    />
  );
}
