import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  useWindowDimensions,
} from "react-native";
import type { Tab } from "./TabCarousel";
import { MOTION, physics } from "../theme/expressive";

/** How far sideways a drag runs before it is taken for a swipe, and how many times farther than it runs down. */
const SWIPE_START = 16;
const SWIPE_SIDEWAYS = 2;
/** A swipe changes the tab by distance, or by speed (points per millisecond) over a shorter distance. */
const SWIPE_DISTANCE = 56;
const SWIPE_SPEED = 0.4;
/**
 * A drag that starts this close to either screen edge is the system's: Android's
 * gesture back, iOS's edge swipe. The page leaves it alone.
 */
const EDGE_ZONE = 24;
/** Past the first or last Space the page follows the finger by this share only, so it feels held. */
const RESISTANCE = 0.25;
/** How long the page takes to slide off, and again to slide in, when a swipe changes the Space. */
const SLIDE_MS = 160;

type Drag = { dx: number; dy: number; vx: number };
type Touch = { x: number; y: number };

/** A drag that runs mostly sideways: a swipe, not a scroll of the list it began on. */
function isSideways(drag: r<Drag>): boolean {
  return (
    Math.abs(drag.dx) > SWIPE_START &&
    Math.abs(drag.dx) > SWIPE_SIDEWAYS * Math.abs(drag.dy)
  );
}

/** The tab a drag to the left or right would move to: the next one, or the previous; null past either end. */
function neighbour(
  tabs: readonly r<Tab>[],
  selected: string,
  dx: number,
): string | null {
  const at = tabs.findIndex((tab: r<Tab>) => tab.key === selected);
  if (at < 0) return null;
  return tabs[at + (dx < 0 ? 1 : -1)]?.key ?? null;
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
  return neighbour(tabs, selected, drag.dx);
}

/** Whether the person has asked the system to reduce motion; read at start and kept current. */
function useReduceMotion(): { current: boolean } {
  const reduced = useRef(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((on: boolean) => {
      if (live) reduced.current = on;
    });
    const watch = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (on: boolean) => {
        reduced.current = on;
      },
    );
    return () => {
      live = false;
      watch.remove();
    };
  }, []);
  return reduced;
}

/**
 * The page's sideways motion, all on the native driver: it follows the finger,
 * slides off the screen and back in when the Space changes, or springs back.
 * `style` goes on the view that moves.
 */
function useSlide() {
  const [x] = useState(() => new Animated.Value(0));
  const [slide] = useState(() => ({
    style: { transform: [{ translateX: x }] },
    follow: (dx: number) => x.setValue(dx),
    /**
     * Slides the page off in the direction of the drag, runs `change` while it
     * is off screen, then brings the page in from the other side. A slide
     * that a new touch interrupted does not go on.
     */
    change: (direction: 1 | -1, width: number, change: () => void) => {
      Animated.timing(x, {
        toValue: direction * width,
        duration: SLIDE_MS,
        useNativeDriver: true,
      }).start(({ finished }: r<{ finished: boolean }>) => {
        if (!finished) return;
        x.setValue(-direction * width);
        change();
        Animated.timing(x, {
          toValue: 0,
          duration: SLIDE_MS,
          useNativeDriver: true,
        }).start();
      });
    },
    springBack: () =>
      // M3 Expressive's default spatial spring (ui.md 1.10).
      Animated.spring(x, {
        toValue: 0,
        ...physics(MOTION.spatial.default),
        useNativeDriver: true,
      }).start(),
  }));
  return slide;
}

/**
 * What a page needs to switch tabs when it is swiped sideways: `handlers` for
 * the view that is swiped, and `style` for the view that moves with the finger
 * (the list). The page follows the finger with a drag that runs mostly
 * sideways (a drag that runs down is left to the list, and one on the tab row,
 * which claims its own sideways drags, scrolls the row), then slides off and in
 * when the Space changes, or springs back when the drag was short and slow. A
 * drag that starts within 24 pt of either screen edge is left to the system.
 * With Reduce Motion on, the Space changes at once and nothing moves. There is
 * no haptic, since the app has no haptics module yet.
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
 * and shows the chosen tab's rows: the switch is a change of tab that slides
 * the list off and the next Space's rows in, not a pan between pages, and
 * costs one pass over the rows and one window of views.
 */
export function useTabSwipe(
  tabs: readonly r<Tab>[],
  selected: string,
  onSelect: (key: string) => void,
) {
  const { width } = useWindowDimensions();
  // The responder is made once; it reads the latest tabs and width through this ref.
  const latest = useRef({ tabs, selected, onSelect, width });
  latest.current = { tabs, selected, onSelect, width };
  const reduced = useReduceMotion();
  const slide = useSlide();
  // Where the finger came down: the drag is measured from it, not from where the responder was granted.
  const touch = useRef<Touch | null>(null);
  const [handlers] = useState(() => {
    const dragOf = (pageX: number, pageY: number, vx: number): Drag | null =>
      touch.current === null
        ? null
        : { dx: pageX - touch.current.x, dy: pageY - touch.current.y, vx };
    const responder = PanResponder.create({
      onMoveShouldSetPanResponder: (event, gesture) => {
        const start = touch.current;
        const drag = dragOf(
          event.nativeEvent.pageX,
          event.nativeEvent.pageY,
          gesture.vx,
        );
        if (start === null || drag === null) return false;
        const edge =
          start.x < EDGE_ZONE || start.x > latest.current.width - EDGE_ZONE;
        return !edge && isSideways(drag);
      },
      onPanResponderMove: (event) => {
        const drag = dragOf(
          event.nativeEvent.pageX,
          event.nativeEvent.pageY,
          0,
        );
        if (drag === null || reduced.current) return;
        const now = latest.current;
        const held = neighbour(now.tabs, now.selected, drag.dx) === null;
        slide.follow(held ? drag.dx * RESISTANCE : drag.dx);
      },
      onPanResponderRelease: (event, gesture) => {
        const drag = dragOf(
          event.nativeEvent.pageX,
          event.nativeEvent.pageY,
          gesture.vx,
        );
        if (drag === null) return;
        const now = latest.current;
        const to = swipeTarget(now.tabs, now.selected, drag);
        if (reduced.current) {
          if (to !== null) now.onSelect(to);
        } else if (to === null) slide.springBack();
        else
          slide.change(drag.dx < 0 ? -1 : 1, now.width, () =>
            latest.current.onSelect(to),
          );
      },
      // The system took the gesture (a call, a notification): nothing is chosen.
      onPanResponderTerminate: () => {
        if (!reduced.current) slide.springBack();
      },
    });
    return {
      ...responder.panHandlers,
      onTouchStart: (
        event: r<{ nativeEvent: { pageX: number; pageY: number } }>,
      ) => {
        touch.current = {
          x: event.nativeEvent.pageX,
          y: event.nativeEvent.pageY,
        };
      },
    };
  });
  return { handlers, style: slide.style };
}
