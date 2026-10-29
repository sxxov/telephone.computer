import { FlashList } from "@shopify/flash-list";
import { HeaderHeightContext } from "expo-router/react-navigation";
import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  Animated,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useActionAreaInset } from "../controls/actionInset";
import { screenMargin } from "../theme/layout";
import { MOTION_ROLES } from "../theme/motion";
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

/** The list holds no item in place when others arrive above it. */
const KEEP_NOTHING = { disabled: true } as const;

/**
 * The room the list leaves at its top for the bar of its host (AD2-9): under a
 * transparent bar (iOS) the page runs the window's whole height, under the
 * bar, so the list starts that far down; under an opaque bar the page is
 * already that much shorter, so it leaves none. It is read from the bar's own
 * height and the list's, never left to the system's inset adjustment, which
 * is applied late and by a rule of its own when the bar changes its height
 * (the large title gives way as search starts) and then left the list's top
 * under the bar. Before the list's first layout it assumes the common case,
 * under the bar.
 */
function useBarRoom(): {
  onLayout: (event: r<LayoutChangeEvent>) => void;
  room: number;
} {
  const header = useContext(HeaderHeightContext) ?? 0;
  const { height: window } = useWindowDimensions();
  const [height, setHeight] = useState<number | null>(null);
  const ios = useTheme().platform === "ios";
  return {
    onLayout: (event: r<LayoutChangeEvent>) =>
      setHeight(event.nativeEvent.layout.height),
    // Android's bar is the toolbar, over a page that starts below it: no room.
    room: !ios
      ? 0
      : height === null
        ? header
        : Math.max(0, header - (window - height)),
  };
}

/**
 * The room as a value that moves to a new one instead of jumping to it (W5-home, "opening the search bar jumps a lot"):
 * the bar's height is reported when the bar has changed, which is after search has started and the results are drawn, so
 * the list's first control sat under the old large title's height and then dropped into place in one frame. The first
 * room is taken as it is; each later one is reached over `insert`, the length of the bar's own change.
 */
function useSettledRoom(room: number): Animated.Value {
  const value = useRef(new Animated.Value(room)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    Animated.timing(value, {
      toValue: room,
      duration: MOTION_ROLES.duration.insert,
      // A padding is layout: the native driver cannot move it.
      useNativeDriver: false,
    }).start();
    return () => value.stopAnimation();
  }, [room, value]);
  return value;
}

/**
 * A long list of groups inside a page or a sheet, virtualised (FlashList):
 * headers, rows in their groups and the notes under them, item by item, so a
 * group of a thousand rows costs only the rows on screen. It starts under the
 * bar (`useBarRoom`), keeps taps while the keyboard is up and lets it go on a
 * drag, and ends with the room that clears the bottom. What it sits on is its
 * container's: a page's base, or a sheet's.
 *
 * It is read from its top and never holds its first item in place
 * (`maintainVisibleContentPosition` off, AD2-9): FlashList's default keeps the
 * item that was first where it was when items arrive above it, which is for
 * a conversation, not for a page of groups. A group that loads after the
 * first draw (a chat's recent searches, read from the database the first time
 * its search opens) then shows at the top, instead of scrolling the group
 * under it up and the new one under the bar, over the controls above the list.
 */
export function GroupedList<Item>(props: r<GroupedListProps<Item>>) {
  const theme = useTheme();
  const margin = screenMargin(
    theme.layout.screenMargins,
    useWindowDimensions().width,
  ).list;
  const bar = useBarRoom();
  const room = useSettledRoom(bar.room);
  // Nothing adjusts the list's insets for it, so its end clears the home indicator, the navigation bar and the action area itself.
  const end = Math.max(useActionAreaInset(), useSafeAreaInsets().bottom);
  return (
    <View style={{ flex: 1 }} onLayout={bar.onLayout}>
      <FlashList
        data={props.items as readonly unknown[]}
        // `r<>` of a type parameter is opaque to TypeScript: each item of `r<{ items: Item[] }>` is an `r<Item>`, handed back untouched.
        keyExtractor={(item: unknown) => props.keyOf(item as r<Item>)}
        getItemType={(item: unknown) => props.kindOf(item as r<Item>)}
        renderItem={({ item }: r<{ item: unknown }>) =>
          props.renderItem(item as r<Item>)
        }
        contentInsetAdjustmentBehavior="never"
        maintainVisibleContentPosition={KEEP_NOTHING}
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
          <Animated.View style={{ paddingTop: room }}>
            {props.top === undefined ? null : (
              <View
                style={{
                  paddingHorizontal: margin,
                  paddingTop: theme.layout.item,
                  paddingBottom: theme.layout.section,
                }}
              >
                {props.top}
              </View>
            )}
          </Animated.View>
        }
        ListFooterComponent={
          <View style={{ paddingBottom: end + theme.layout.section }} />
        }
      />
    </View>
  );
}
