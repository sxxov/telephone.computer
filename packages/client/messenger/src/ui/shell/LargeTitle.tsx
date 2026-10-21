import type { NativeStackNavigationOptions as BarOptions } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, View } from "react-native";
import { HIDDEN } from "../components/a11y";
import { Text } from "../components/Text";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/**
 * Android's M3 large top app bar (ui.md 1.10, 3.12): the native stack's
 * Material toolbar keeps the navigation icon and the actions in its 64 dp row,
 * and the large title (headlineMedium) sits in the expanded area under it,
 * with any pinned content (a screen's tabs) below. As the list scrolls, the
 * expanded area collapses with it and the title moves into the toolbar as
 * the small title; content then scrolls under the bar, which takes
 * surfaceContainer, flat, as M3 top app bars do. react-native-screens draws
 * no large title on Android (iOS draws its own, `useBar().largeTitle`), so the
 * kit draws the expanded area itself, over the top of the list.
 */

/** The expanded area's room around the title: M3 Expressive's large flexible bar is 120 dp, its toolbar row 64. */
const TITLE_TOP = 8;
const TITLE_BOTTOM = 12;
/** The expanded area before it is measured: the title's line and its room. */
const TITLE_AREA = TITLE_TOP + 36 + TITLE_BOTTOM;

type ScrollEvent = r<{ nativeEvent: { contentOffset: { y: number } } }>;

/** What a screen keeps of its large title: how far its list has scrolled, and whether the title has collapsed. */
export type LargeTitle = {
  /** The list's offset, which moves the expanded area. */
  offset: Animated.Value;
  /** The expanded area has scrolled away: the title is the toolbar's, and content runs under the bar. */
  collapsed: boolean;
  /** The expanded area's height, as laid out (it grows with the font size). */
  titleHeight: number;
  /** The whole header's height, title and pinned content: the room the list leaves above its first row. */
  inset: number;
  /** The list's scroll events. */
  onScroll: (event: ScrollEvent) => void;
  onTitleHeight: (height: number) => void;
  onHeaderHeight: (height: number) => void;
};

/** What a list under a large title takes: its scroll events move the title, and its first row starts `inset` below its top. */
export type LargeTitleList = {
  onScroll: LargeTitle["onScroll"];
  inset: number;
};

/**
 * A screen's large title state, driven by its list's scroll events (Android).
 * The title opens again whenever `drawing` changes: the screen draws its list
 * anew, at its top (a search that opened and closed over it).
 *
 * @deprecated The kit's screen templates (`ListScreen`, `ScreenHeader`, UL-16) draw the large title; Chats moves with UL-20, and UL-30 removes it.
 */
export function useLargeTitle(drawing: unknown): LargeTitle {
  const offset = useRef(new Animated.Value(0)).current;
  const [collapsed, setCollapsed] = useState(false);
  const [titleHeight, setTitleHeight] = useState(TITLE_AREA);
  const [inset, setInset] = useState(0);
  // The scroll handler runs on every frame; it renders again only when the title crosses its height.
  const latest = useRef({ collapsed, titleHeight });
  latest.current = { collapsed, titleHeight };
  const settle = (y: number) => {
    const now = y >= latest.current.titleHeight;
    if (now !== latest.current.collapsed) setCollapsed(now);
  };
  const drawn = useRef(drawing);
  useEffect(() => {
    if (Object.is(drawn.current, drawing)) return;
    drawn.current = drawing;
    offset.setValue(0);
    setCollapsed(false);
  }, [drawing, offset]);
  return {
    offset,
    collapsed,
    titleHeight,
    inset,
    onScroll: (event: ScrollEvent) => {
      const { y } = event.nativeEvent.contentOffset;
      offset.setValue(y);
      settle(y);
    },
    onTitleHeight: setTitleHeight,
    onHeaderHeight: setInset,
  };
}

/**
 * The top app bar's options for the title's state: the small title only once
 * the large one has collapsed, and the bar's colour, surface while it is
 * expanded and surfaceContainer once content runs under it.
 *
 * @deprecated The kit's screen templates (`ListScreen`, `ScreenHeader`, UL-16) draw the large title; Chats moves with UL-20, and UL-30 removes it.
 */
export function largeTitleBar(
  theme: r<Theme>,
  title: string,
  collapsed: boolean,
): BarOptions {
  return {
    headerTitle: collapsed ? title : "",
    headerStyle: { backgroundColor: largeTitleColor(theme, collapsed) },
  };
}

/** The bar's colour, which the expanded area and the pinned content share so the three are one surface. */
function largeTitleColor(theme: r<Theme>, collapsed: boolean) {
  return collapsed ? theme.tokens.card : theme.tokens.backgroundList;
}

/**
 * The expanded area and what is pinned under it, over the top of the list:
 * it moves up with the list until the title has gone under the toolbar, and
 * the pinned content then stays. The list leaves `inset` above its first row.
 * The title is the screen's heading for a screen reader while it shows; the
 * toolbar's title says it once it has collapsed.
 *
 * @deprecated The kit's screen templates (`ListScreen`, `ScreenHeader`, UL-16) draw the large title; Chats moves with UL-20, and UL-30 removes it.
 */
export function LargeTitleHeader(
  props: r<{ title: string; state: LargeTitle; children: ReactNode }>,
) {
  const theme = useTheme();
  const { state } = props;
  const travel = state.titleHeight;
  return (
    <Animated.View
      onLayout={(event: r<{ nativeEvent: { layout: { height: number } } }>) =>
        state.onHeaderHeight(event.nativeEvent.layout.height)
      }
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        backgroundColor: largeTitleColor(theme, state.collapsed),
        transform: [
          {
            translateY: state.offset.interpolate({
              inputRange: [0, travel],
              outputRange: [0, -travel],
              extrapolate: "clamp",
            }),
          },
        ],
      }}
    >
      <View
        {...(state.collapsed ? HIDDEN : {})}
        onLayout={(event: r<{ nativeEvent: { layout: { height: number } } }>) =>
          state.onTitleHeight(event.nativeEvent.layout.height)
        }
        style={{
          paddingHorizontal: theme.space.lg,
          paddingTop: TITLE_TOP,
          paddingBottom: TITLE_BOTTOM,
        }}
      >
        <Text role="largeTitle" header numberOfLines={1}>
          {props.title}
        </Text>
      </View>
      {props.children}
    </Animated.View>
  );
}
