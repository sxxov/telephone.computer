import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useRef, useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { useTheme } from "../../theme/useTheme";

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
 * Put `onLayout` on the page's scroll view (it measures its height).
 */
export function useBarRoom(opaque = false): {
  onLayout: (event: r<LayoutChangeEvent>) => void;
  room: number;
  /** The page's own height, once laid out. */
  height: number | null;
} {
  const reported = useContext(HeaderHeightContext) ?? 0;
  const { height: window, fontScale } = useWindowDimensions();
  const peak = useRef({ key: "", height: 0 });
  const key = `${String(fontScale)}|${String(window)}`;
  peak.current =
    peak.current.key === key
      ? { key, height: Math.max(peak.current.height, reported) }
      : { key, height: reported };
  const [height, setHeight] = useState<number | null>(null);
  const ios = useTheme().platform === "ios";
  return {
    onLayout: (event: r<LayoutChangeEvent>) =>
      setHeight(event.nativeEvent.layout.height),
    height,
    room: ios && !opaque ? peak.current.height : 0,
  };
}
