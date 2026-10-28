import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useRef, useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { barTitleFonts } from "../../theme/typeStyles";
import { useTheme } from "../../theme/useTheme";

/** iOS's navigation bar row under the status bar, in points. */
const BAR_ROW = 44;

/**
 * The large title's region under the bar row: its line (a 34 pt title is 41 pt tall, the ratio holds as the title
 * grows with the text size) and 21 pt of the bar's own room around it, which is 62 pt at the default size.
 */
const LARGE_TITLE_LINE = 41 / 34;
const LARGE_TITLE_ROOM = 21;

/**
 * The least a bar reports once its large title is counted, above the bar row: the first report a page gets comes
 * before the large title and the back button are laid out and is shorter than this.
 */
const LARGE_TITLE_LEAST = 20;

/**
 * The bar's height the declared header will have, from its own metrics: the status bar's inset, the bar row and the
 * large title at this text size (`barTitleFonts`, the size the route's options give the title). It stands in for the
 * system's first report, which is short until the bar has laid out its large title (the body opened 66 pt too high
 * under its title and dropped into place one frame later, UL-69).
 */
function declaredHeight(top: number, fontScale: number): number {
  const title = barTitleFonts("ios", fontScale)?.largeTitle.fontSize ?? 34;
  return (
    top + BAR_ROW + Math.round(LARGE_TITLE_ROOM + title * LARGE_TITLE_LINE)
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
  // The first report, before the bar has counted its large title, is short: the declared header stands in for it.
  const reported =
    ios && large && given < top + BAR_ROW + LARGE_TITLE_LEAST
      ? declaredHeight(top, fontScale)
      : given;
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
