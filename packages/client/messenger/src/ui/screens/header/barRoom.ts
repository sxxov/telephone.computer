import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useRef, useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { barTitleFonts } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";

/** iOS's navigation bar row under the status bar, in points. */
const BAR_ROW = 44;

/**
 * The large title's region under the bar row, in points: 62 at the default size (a 34 pt title in a 41 pt line and the
 * bar's own room around it), and growing by a third of the title's growth after it: the system sets its large title
 * in its own line, which grows with the text size much less than the font does (measured at the largest standard size,
 * a 40 pt title: 64 pt, where scaling the line with the font said 69, the art director's check).
 */
const LARGE_TITLE_REGION = 62;
const LARGE_TITLE_BASE = 34;
const LARGE_TITLE_GROWTH = 1 / 3;

/**
 * What the bar's own search field stacked under the large title adds to the bar, in points: the 44 pt field and the
 * 10 pt under it (UL-07), growing by 40 pt per unit of text scale after the default (measured: 54 at the default size,
 * 68 at the largest standard size, scale 1.353; the bar reports its height with the field's room counted once it is
 * laid out). Leaving it out left a page that reserves its own room starting under the field, with the first block under
 * it, the filter pills, behind the field and cut by the first row (K-2).
 */
const SEARCH_ROOM = 54;
const SEARCH_GROWTH = 40;

/** What the stacked search field adds to the bar at this text scale, in points (see `SEARCH_ROOM`). */
export function searchRoom(fontScale: number): number {
  return Math.round(SEARCH_ROOM + (fontScale - 1) * SEARCH_GROWTH);
}

/** What the bar has under its row once the large title has collapsed, in points (measured: 116 on a 62 pt inset, with or without a search). */
const BAR_BELOW = 10;

/**
 * The bar's height once its large title has collapsed: the status bar's inset, the bar row and what the bar has
 * under it, and under a stacked search the field's room too, in points (measured with a search at the default size,
 * 170 on a 62 pt inset, and at the largest standard size, 184). A bar this high has nothing of a large title left in it.
 */
export function collapsedBarHeight(
  top: number,
  fontScale: number,
  search: boolean,
): number {
  return top + BAR_ROW + BAR_BELOW + (search ? searchRoom(fontScale) : 0);
}

/**
 * How far a report of the bar's height may be from the declared one and still be the bar's own: the first reports of
 * a page opened by link over Search came out 68 pt short (before the large title) and 106 pt tall (with the search
 * field's extra height), and a page that believed either was laid out 68 pt high or 106 pt low and dropped into place
 * (UL-69, the art director's first-run checks).
 */
const PLAUSIBLE = 12;

/**
 * The bar's height the declared header will have, from its own metrics: the status bar's inset, the bar row and the
 * large title at this text size (`barTitleFonts`, the size the route's options give the title) and, under a stacked
 * search, the field's room. It stands in for the
 * system's reports where they are not the bar's own (the body opened 66 pt too high under its title and dropped into
 * place one frame later, UL-69).
 */
export function declaredHeight(
  top: number,
  fontScale: number,
  search: boolean,
): number {
  const title =
    barTitleFonts("ios", fontScale)?.largeTitle.fontSize ?? LARGE_TITLE_BASE;
  const field = search ? searchRoom(fontScale) : 0;
  return (
    top +
    BAR_ROW +
    Math.round(
      LARGE_TITLE_REGION + (title - LARGE_TITLE_BASE) * LARGE_TITLE_GROWTH,
    ) +
    field
  );
}

/** A scroll event, as far as the room reads it. */
type ScrollEvent = { nativeEvent: { contentOffset: { y: number } } };

/**
 * The room a scrolling page leaves at its top for the bar of its host
 * (AD0-81, AD1-17). Under a transparent bar (iOS) the page runs under the bar,
 * so its content starts as far down as the bar is high, counted from the
 * page's own top (the window's in a page of the app, the card's in a sheet,
 * where the bar's height leaves out the status bar the card clears). An opaque
 * bar (`opaque`: a pinned top, not a list that scrolls under it) leaves the
 * page below it already, so there is no room to leave.
 *
 * It is read from the bar's own height, never left to the system's inset
 * adjustment (`contentInsetAdjustmentBehavior="automatic"`), which is applied
 * late and by a rule of its own when the bar changes its height (the large
 * title grows with the text size, a custom back or Skip arrives after the
 * first layout): the content then started 16 pt under its title, or the page
 * opened scrolled so that the large title had already collapsed. The page's
 * content offset is 0 at rest, where the large title is expanded. The bar's
 * height shrinks while its large title collapses as the page scrolls; the room
 * keeps the tallest the bar has been at this size of text and window, so the
 * content never moves as it collapses. Android's bar is the toolbar, over a
 * page that starts below it: no room.
 *
 * The bar collapses only as the page scrolls, so until the page has scrolled
 * the room is the bar's height now, not the tallest it was: a page opened by
 * link over another one (Search) was first given a bar twice its height while
 * its own was measured (274 pt, then 168), and the tallest kept the room that
 * large, a hole of 100 pt between its title and its words (UL-61).
 *
 * Put `onLayout` and `onScroll` on the page's scroll view (it measures its
 * height, and says when the page has scrolled).
 */
export function useBarRoom(
  opaque = false,
  /** The route declares a large title (the default); an inline title's bar is the bar row alone. */
  large = true,
  /** The header stacks the bar's own search field under the large title: the bar's height counts its room too. */
  search = false,
): {
  onLayout: (event: r<LayoutChangeEvent>) => void;
  /** The page's scroll events: the bar can collapse from the first one. */
  onScroll: (event: r<ScrollEvent>) => void;
  room: number;
  /** The page's own height, once laid out. */
  height: number | null;
} {
  const { height: window, fontScale } = useWindowDimensions();
  const top = useSafeAreaInsets().top;
  const given = useContext(HeaderHeightContext) ?? 0;
  const ios = useTheme().platform === "ios";
  // The declared header stands in for every report that is not the bar's own: short before the bar has counted its
  // large title, tall when a search field's room was counted with it.
  const declared = declaredHeight(top, fontScale, large && search);
  const reported =
    ios && large && Math.abs(given - declared) > PLAUSIBLE ? declared : given;
  const peak = useRef({ key: "", height: 0 });
  const scrolled = useRef(false);
  const key = `${String(fontScale)}|${String(window)}`;
  peak.current =
    peak.current.key === key && scrolled.current
      ? { key, height: Math.max(peak.current.height, reported) }
      : { key, height: reported };
  const [height, setHeight] = useState<number | null>(null);
  return {
    onLayout: (event: r<LayoutChangeEvent>) =>
      setHeight(event.nativeEvent.layout.height),
    onScroll: (event: r<ScrollEvent>) => {
      if (event.nativeEvent.contentOffset.y > 1) scrolled.current = true;
    },
    height,
    room: ios && !opaque ? peak.current.height : 0,
  };
}
