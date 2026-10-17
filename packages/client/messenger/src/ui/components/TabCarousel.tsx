import { useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Badge, badgeCount } from "./Badge";
import { GlassIconButton } from "./GlassIconButton";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type Tab = {
  key: string;
  label: string;
  /** Unread items in the tab; zero shows no badge. */
  count?: number;
};

export type TabCarouselProps = {
  tabs: readonly Tab[];
  selected: string;
  onSelect: (key: string) => void;
  /** Names the tab list for screen readers: "Chat views". */
  label: string;
  /** A round button after the last tab, such as "New Space": Plus on iOS, the New Space icon on Android. */
  trailing?: { label: string; onPress: () => void };
};

/** An iOS tab's capsule is this much shorter than the touch target around it, which is the theme's hit size. */
const IOS_CAPSULE_INSET = 8;

/** What a screen reader says for a tab: its name, and its unread count when it has one. */
function tabLabel(tab: r<Tab>): string {
  const count = tab.count ?? 0;
  return count > 0 ? `${tab.label}, ${badgeCount(count)} unread` : tab.label;
}

type TabItemProps = {
  tab: Tab;
  selected: boolean;
  onSelect: (key: string) => void;
};

/**
 * An iOS tab: a capsule, filled in the tonal tint when it is the selected one,
 * with the unread count after the name. The capsule is shorter than the touch
 * target around it, and the whole target dims while pressed.
 */
function IosTab(props: r<TabItemProps>) {
  const theme = useTheme();
  const count = props.tab.count ?? 0;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={tabLabel(props.tab)}
      onPress={() => props.onSelect(props.tab.key)}
      {...pressFeedback(theme, {
        height: theme.size.hit,
        justifyContent: "center",
      })}
    >
      <View
        style={{
          height: theme.size.hit - IOS_CAPSULE_INSET,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingHorizontal: theme.space.lg,
          borderRadius: theme.radius.capsule,
          backgroundColor: props.selected ? theme.tokens.secondary : undefined,
        }}
      >
        <Text
          role="callout"
          strong
          color={props.selected ? "label" : "labelSecondary"}
          numberOfLines={1}
        >
          {props.tab.label}
        </Text>
        {count > 0 && <Badge count={count} size="compact" />}
      </View>
    </Pressable>
  );
}

/**
 * An Android tab, from the Material 3 scrollable tab row: the label in the
 * tab type, a 3 dp indicator under the selected one, and the unread count at
 * the label's top right corner, with the ripple of a pressed tab.
 */
function AndroidTab(props: r<TabItemProps>) {
  const theme = useTheme();
  const count = props.tab.count ?? 0;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={tabLabel(props.tab)}
      onPress={() => props.onSelect(props.tab.key)}
      {...pressFeedback(theme, {
        height: theme.size.hit,
        justifyContent: "center",
        paddingHorizontal: theme.space.lg,
      })}
    >
      <Text
        role="tab"
        strong={props.selected}
        color={props.selected ? "label" : "labelSecondary"}
        numberOfLines={1}
      >
        {props.tab.label}
      </Text>
      {count > 0 && (
        <View style={{ position: "absolute", top: 6, right: 3 }}>
          <Badge count={count} size="compact" />
        </View>
      )}
      {props.selected && (
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            left: theme.space.lg,
            right: theme.space.lg,
            bottom: 0,
            height: 3,
            borderTopLeftRadius: 3,
            borderTopRightRadius: 3,
            backgroundColor: theme.tokens.primary,
          }}
        />
      )}
    </Pressable>
  );
}

/**
 * The tabs that switch a list: capsule tabs on iOS (the selected one filled),
 * Material scrollable tabs with an indicator on Android. The row scrolls
 * sideways edge to edge, and ends with the optional round button.
 */
export function TabCarousel(props: r<TabCarouselProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const TabView = ios ? IosTab : AndroidTab;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // A sideways drag on the row scrolls the row, and is not the page's swipe
      // between tabs (`useTabSwipe`): the row asks to be the responder first.
      onMoveShouldSetResponder={() => true}
      accessibilityRole="tablist"
      accessibilityLabel={props.label}
      contentContainerStyle={{
        alignItems: "center",
        gap: ios ? theme.space.sm : 0,
        paddingLeft: ios ? theme.space.lg : 0,
        paddingRight: ios ? theme.space.lg : theme.space.sm,
      }}
    >
      {props.tabs.map((tab: r<Tab>) => (
        <TabView
          key={tab.key}
          tab={tab}
          selected={tab.key === props.selected}
          onSelect={props.onSelect}
        />
      ))}
      {props.trailing !== undefined && (
        <GlassIconButton
          icon={ios ? "add" : "newGroup"}
          size="small"
          label={props.trailing.label}
          onPress={props.trailing.onPress}
        />
      )}
    </ScrollView>
  );
}

/** How far sideways a drag runs before it is taken for a swipe, and how many times farther than it runs down. */
const SWIPE_START = 16;
const SWIPE_SIDEWAYS = 2;
/** A swipe changes the tab by distance, or by speed (points per millisecond) over a shorter distance. */
const SWIPE_DISTANCE = 56;
const SWIPE_SPEED = 0.4;

type Drag = { dx: number; dy: number; vx: number };

/** A drag that runs mostly sideways: a swipe, not a scroll of the list it began on. */
function isSideways(drag: r<Drag>): boolean {
  return (
    Math.abs(drag.dx) > SWIPE_START &&
    Math.abs(drag.dx) > SWIPE_SIDEWAYS * Math.abs(drag.dy)
  );
}

/**
 * The tab a finished drag moves to: the next tab for a swipe to the left, the
 * previous one for a swipe to the right, as a pager turns; null for a drag
 * that was not a swipe, was too short and slow, or runs past the first or last
 * tab. The tabs are in the list's own order, with no wrap-around.
 */
function swipeTarget(
  tabs: readonly r<Tab>[],
  selected: string,
  drag: r<Drag>,
): string | null {
  if (!isSideways(drag)) return null;
  if (Math.abs(drag.dx) < SWIPE_DISTANCE && Math.abs(drag.vx) < SWIPE_SPEED)
    return null;
  const at = tabs.findIndex((tab: r<Tab>) => tab.key === selected);
  if (at < 0) return null;
  return tabs[at + (drag.dx < 0 ? 1 : -1)]?.key ?? null;
}

/**
 * Handlers that make a view switch tabs when it is swiped sideways. A drag
 * that runs mostly sideways over the list is taken by the view, and it cancels
 * a press under the finger; a drag that runs down is left to the list, and one
 * on the tab row (which claims its own sideways drags) scrolls the row.
 *
 * Why not a paging list of one page per tab (NU-04, measured with 5,000 chats
 * and four Spaces, JS render in the unit-test rig, median of 40 runs): the
 * rows of a Space come from one pass over the loaded chats (0.03 ms for 5,000),
 * and a window of 20 rows costs 0.15 ms and 20 host views each, so one page is
 * 0.24 ms and 400 host views, three pages 0.5 ms and 1,200, five pages 0.9 ms
 * and 2,000. The JS cost is small either way; the views and the native bar
 * decide. The native bar follows the first scroll view of the screen (its
 * large title collapses with it and its scroll edge effect is drawn for it,
 * found by react-native-screens down the first children), and a pager's
 * horizontal scroll view would be that first one. So one list stays mounted
 * and shows the chosen tab's rows: the switch is a change of tab, not a pan
 * between pages, and costs one pass over the rows and one window of views.
 */
export function useTabSwipe(
  tabs: readonly r<Tab>[],
  selected: string,
  onSelect: (key: string) => void,
) {
  // The responder is made once; it reads the latest tabs through this ref.
  const latest = useRef({ tabs, selected, onSelect });
  latest.current = { tabs, selected, onSelect };
  const [responder] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, drag) => isSideways(drag),
      onPanResponderRelease: (_event, drag) => {
        const now = latest.current;
        const to = swipeTarget(now.tabs, now.selected, drag);
        if (to !== null) now.onSelect(to);
      },
    }),
  );
  return responder.panHandlers;
}
