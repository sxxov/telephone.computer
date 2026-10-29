import { useMemo, useRef, useState } from "react";
import { Animated } from "react-native";
import type { SearchFieldProps } from "../../fields/types";
import { useTheme } from "../../theme/useTheme";
import type { ScreenHeaderProps } from "./types";

/** A scroll view's scroll event, as far as the header reads it. */
type ScrollEvent = r<{ nativeEvent: { contentOffset: { y: number } } }>;
/** A view's layout event, as far as the header reads it. */
type LayoutEvent = r<{
  nativeEvent: { layout: { y: number; height: number } };
}>;

/** The header's search, as the screen passes it: everything but where it sits. */
type HeaderSearch = Omit<SearchFieldProps, "placement">;

/** Where a native list's lead block sits in the window, in dp from the window's top (`onGloballyPositioned`). */
type LeadLayout = r<{ y: number }>;

/**
 * How far content must have scrolled for the bar to take its scrolled tone: any (a dp or two is a scroll, not a
 * rest that jitters).
 */
const UNDER = 1;

/**
 * The offset before any scroll event has said where the page is: far above the large title's rest, so everything that
 * follows the offset draws the rest (the large title whole) until the page reports.
 */
const UNREPORTED = -10_000;

/** What a screen's header keeps while the page is on screen. */
export type HeaderState = {
  /** Search is active: the title and the pills give way to the results. */
  searching: boolean;
  /**
   * Android: the large title has scrolled under the top app bar, which then
   * shows it as its own title. Never on iOS, whose bar collapses its own.
   */
  collapsed: boolean;
  /**
   * Android: content has scrolled under the top app bar, which then steps to its scrolled container tone, as M3's
   * large top app bar does (AD5-4). Never on iOS, whose edge effect is the system's.
   */
  under: boolean;
  /** The search the header draws, telling the header (and the screen) when search starts and ends. */
  search: HeaderSearch | undefined;
  /** The page's scroll events, which collapse the title once it has gone under the bar. */
  onScroll: (event: ScrollEvent) => void;
  /**
   * iOS: the page's scroll offset as the system reports it (the negative of the bar's height while a large title
   * collapses), for what follows the scroll a frame at a time (`BarVeil`). Starts where a page rests with its large
   * title whole; only a list that reports its scroll moves it.
   */
  offset: Animated.Value;
  /** The title's layout in the scrolled content: its end is where it has gone under the bar. */
  onTitleLayout: (event: LayoutEvent) => void;
  /**
   * Android: a native list (Compose's `LazyColumn`) reports no scroll, so the list's first block, which holds the
   * title, tells where it sits in the window as the list moves it, and its distance from where it rests is the scroll.
   */
  onLeadPlaced: (layout: LeadLayout) => void;
  /** Android: the list's first block left the screen (scrolled up and out of the list's composition). */
  onLeadGone: () => void;
};

/**
 * The header's state, on both platforms: whether search is active (the
 * search field's `onActiveChange`, passed on to the screen), and on Android
 * whether the large title drawn in content has scrolled under the top app
 * bar. A page whose header does not scroll (a fixed header over a list
 * container) never collapses it: its title stays on screen.
 */
export function useHeaderState(header: r<ScreenHeaderProps>): HeaderState {
  const [searching, setSearching] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [under, setUnder] = useState(false);
  // Only Android's bar changes with the scroll: iOS's bar is the system's, and a page that rendered its header again
  // as it scrolled set the bar's options again under the system's own collapse (the How It Works gap, AD5-1).
  const android = useTheme().platform === "android";
  // The scroll handler runs on every frame; the header renders again only when the title crosses its end.
  const titleEnd = useRef(Number.POSITIVE_INFINITY);
  const live = useRef({ collapsed, under, android });
  live.current = { collapsed, under, android };
  // A native list: where its first block rests (the highest it was seen) and how far it has scrolled since.
  const lead = useRef({ rest: Number.NEGATIVE_INFINITY, scrolled: 0 });
  const latest = useRef(header.search);
  latest.current = header.search;
  const offset = useRef(new Animated.Value(UNREPORTED)).current;
  const handlers = useMemo(() => {
    const scrollTo = (offset: number) => {
      const past = offset >= titleEnd.current;
      if (past !== live.current.collapsed) setCollapsed(past);
      const lifted = live.current.android && offset > UNDER;
      if (lifted !== live.current.under) setUnder(lifted);
    };
    return {
      onScroll: (event: ScrollEvent) => {
        const { y } = event.nativeEvent.contentOffset;
        // Android's header follows the scroll through `scrollTo` alone.
        if (!live.current.android) offset.setValue(y);
        scrollTo(y);
      },
      onLeadPlaced: (layout: LeadLayout) => {
        lead.current.rest = Math.max(lead.current.rest, layout.y);
        lead.current.scrolled = lead.current.rest - layout.y;
        scrollTo(lead.current.scrolled);
      },
      onLeadGone: () => {
        // Before the block was first placed (or while it rests) there is nothing it has scrolled away from.
        if (lead.current.scrolled > 0) scrollTo(Number.POSITIVE_INFINITY);
      },
      onTitleLayout: (event: LayoutEvent) => {
        const { y, height } = event.nativeEvent.layout;
        titleEnd.current = y + height;
      },
      onActiveChange: (active: boolean) => {
        setSearching(active);
        latest.current?.onActiveChange?.(active);
      },
    };
  }, [offset]);
  const search =
    header.search === undefined
      ? undefined
      : { ...header.search, onActiveChange: handlers.onActiveChange };
  return {
    searching,
    collapsed: collapsed && !searching,
    under: under && !searching,
    search,
    onScroll: handlers.onScroll,
    offset,
    onTitleLayout: handlers.onTitleLayout,
    onLeadPlaced: handlers.onLeadPlaced,
    onLeadGone: handlers.onLeadGone,
  };
}

/** What a native form's first block tells the header, so the header knows how far the list has scrolled (Android, AD5-4). */
export function leadTrack(state: r<HeaderState>) {
  return { onPlaced: state.onLeadPlaced, onGone: state.onLeadGone };
}
