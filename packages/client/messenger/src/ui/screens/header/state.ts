import { useMemo, useRef, useState } from "react";
import type { SearchFieldProps } from "../../fields/types";
import type { ScreenHeaderProps } from "./types";

/** A scroll view's scroll event, as far as the header reads it. */
type ScrollEvent = r<{ nativeEvent: { contentOffset: { y: number } } }>;
/** A view's layout event, as far as the header reads it. */
type LayoutEvent = r<{
  nativeEvent: { layout: { y: number; height: number } };
}>;

/** The header's search, as the screen passes it: everything but where it sits. */
type HeaderSearch = Omit<SearchFieldProps, "placement">;

/** What a screen's header keeps while the page is on screen. */
export type HeaderState = {
  /** Search is active: the title and the pills give way to the results. */
  searching: boolean;
  /**
   * Android: the large title has scrolled under the top app bar, which then
   * shows it as its own title. Never on iOS, whose bar collapses its own.
   */
  collapsed: boolean;
  /** The search the header draws, telling the header (and the screen) when search starts and ends. */
  search: HeaderSearch | undefined;
  /** The page's scroll events, which collapse the title once it has gone under the bar. */
  onScroll: (event: ScrollEvent) => void;
  /** The title's layout in the scrolled content: its end is where it has gone under the bar. */
  onTitleLayout: (event: LayoutEvent) => void;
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
  // The scroll handler runs on every frame; the header renders again only when the title crosses its end.
  const titleEnd = useRef(Number.POSITIVE_INFINITY);
  const live = useRef(collapsed);
  live.current = collapsed;
  const latest = useRef(header.search);
  latest.current = header.search;
  const handlers = useMemo(
    () => ({
      onScroll: (event: ScrollEvent) => {
        const past = event.nativeEvent.contentOffset.y >= titleEnd.current;
        if (past !== live.current) setCollapsed(past);
      },
      onTitleLayout: (event: LayoutEvent) => {
        const { y, height } = event.nativeEvent.layout;
        titleEnd.current = y + height;
      },
      onActiveChange: (active: boolean) => {
        setSearching(active);
        latest.current?.onActiveChange?.(active);
      },
    }),
    [],
  );
  const search =
    header.search === undefined
      ? undefined
      : { ...header.search, onActiveChange: handlers.onActiveChange };
  return {
    searching,
    collapsed: collapsed && !searching,
    search,
    onScroll: handlers.onScroll,
    onTitleLayout: handlers.onTitleLayout,
  };
}
