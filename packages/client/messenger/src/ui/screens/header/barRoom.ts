import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useRef, useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { useTheme } from "../../theme/useTheme";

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
export function useBarRoom(opaque = false): {
  onLayout: (event: r<LayoutChangeEvent>) => void;
  /** The page's scroll events: the bar can collapse from the first one. */
  onScroll: (event: r<ScrollEvent>) => void;
  room: number;
  /** The page's own height, once laid out. */
  height: number | null;
} {
  const reported = useContext(HeaderHeightContext) ?? 0;
  const { height: window, fontScale } = useWindowDimensions();
  const peak = useRef({ key: "", height: 0 });
  const scrolled = useRef(false);
  const key = `${String(fontScale)}|${String(window)}`;
  peak.current =
    peak.current.key === key && scrolled.current
      ? { key, height: Math.max(peak.current.height, reported) }
      : { key, height: reported };
  const [height, setHeight] = useState<number | null>(null);
  const ios = useTheme().platform === "ios";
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
