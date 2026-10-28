import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext, useRef } from "react";
import { useWindowDimensions, View, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HIDDEN } from "../../primitives/a11y";
import { useTheme } from "../../theme/useTheme";
import { collapsedBarHeight, searchRoom } from "./barRoom";

/** How tall each band of the edge's ramp is, in points: fine enough to read as one soft edge, few enough to stay cheap. */
const BAND = 2;

/**
 * How far above the collapsed height a report of the bar's height must be to show that the bar has had its large
 * title: a page opened by link over another one was first told a bar without its large title, which is the collapsed
 * height too, for a frame or two (UL-69). Half of the smallest large title's region is clear of every such report.
 */
const HAD_LARGE_TITLE = 30;

/**
 * How far above the collapsed height the bar may still be, in points, and have its large title count as gone: the
 * bar is the collapsed height plus the region the large title has left, so this is the last few points of it.
 */
const GONE = 8;

/**
 * iOS: the page's own tone behind a header's bar and its pinned search field (R2-3, T10, T16). The system's scroll
 * edge effect fades content out under the bar's title only, and at the largest text the words that scrolled up still
 * read through it, behind the clock and the inline title; the stacked field, which stays under the collapsed title, is
 * clear glass over whatever scrolls beneath it, and the words of a row read through that too. So:
 * - Under a stacked search the veil is the page's tone over the field's room (the bottom of the bar's height, which
 *   follows the large title as it collapses) with a soft edge below it, so content is out of sight before it reaches
 *   the field and fades in under it. While the large title shows it stops at the field's top: the large title is
 *   drawn under the page's content, so a veil over it hides it.
 * - Once the large title has collapsed (the bar is down to its row, and the field's room if there is one, after it
 *   has been seen taller; an inline title's bar always is) it starts at the screen's top edge instead, so the status
 *   bar, the title row and the field are one region of the page's tone, with the same soft edge below it.
 * - A large-title page without a search has no veil while its title shows (the system's edge effect is enough there).
 * - A page that opened with its large title already scrolled away (`restAtEnd`) never reports a tall bar to be seen
 *   by: it counts as collapsed from its first frame, until the person scrolls it back and the bar is seen tall.
 * It sits over the page's content and under the native bar, takes no touches and is hidden from screen readers.
 */
export function BarVeil(
  props: r<{
    page: ColorValue;
    /** The header's title is large at rest. */
    large: boolean;
    /** The header stacks the bar's own search field under its title. */
    search: boolean;
    /** The page opened with its large title already scrolled away, so the bar is never seen tall until it is scrolled back. */
    opened?: boolean;
  }>,
) {
  const theme = useTheme();
  const bar = useContext(HeaderHeightContext) ?? 0;
  const fontScale = useWindowDimensions().fontScale;
  const top = useSafeAreaInsets().top;
  const field = props.search ? searchRoom(fontScale) : 0;
  const collapsed = collapsedBarHeight(top, fontScale, props.search);
  // Whether this bar has had its large title at this text size: only then is a low report a collapse.
  const seen = useRef({ scale: fontScale, large: false });
  if (seen.current.scale !== fontScale)
    seen.current = { scale: fontScale, large: false };
  if (bar > collapsed + HAD_LARGE_TITLE) seen.current.large = true;
  const gone =
    !props.large ||
    (seen.current.large ? bar <= collapsed + GONE : props.opened === true);
  const length = theme.layout.headerEdgeFade;
  const count = Math.max(1, Math.floor(length / BAND));
  if (bar <= 0 || bar < field || (!props.search && !gone)) return null;
  const start = gone ? 0 : bar - field;
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{ position: "absolute", top: start, left: 0, right: 0 }}
    >
      <View style={{ height: bar - start, backgroundColor: props.page }} />
      {Array.from({ length: count }, (_: unknown, index: number) => (
        <View
          key={index}
          style={{
            height: BAND,
            backgroundColor: props.page,
            opacity: 1 - (index + 0.5) / count,
          }}
        />
      ))}
    </View>
  );
}
