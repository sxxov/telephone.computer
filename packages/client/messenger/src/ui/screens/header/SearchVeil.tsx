import { HeaderHeightContext } from "expo-router/react-navigation";
import { useContext } from "react";
import { useWindowDimensions, View, type ColorValue } from "react-native";
import { HIDDEN } from "../../primitives/a11y";
import { useTheme } from "../../theme/useTheme";
import { searchRoom } from "./barRoom";

/** How tall each band of the edge's ramp is, in points: fine enough to read as one soft edge, few enough to stay cheap. */
const BAND = 2;

/**
 * iOS: the page's own tone behind a header's pinned search field (R2-3, T10, T16). The system's scroll edge
 * effect fades content out under the bar's title only; the stacked field, which stays under the collapsed title,
 * is clear glass over whatever scrolls beneath it, and at the largest text the words of a row read through it. The veil
 * is the page's tone over the field's room (the bottom of the bar's height, which follows the large title as it
 * collapses) with a soft edge below it, so content is out of sight before it reaches the field and fades in under
 * it. It stops at the field's top: the large title is drawn under the page's content, so a veil over it hides it.
 * It sits over the page's content and under the native bar, takes no touches and is hidden from screen readers.
 */
export function SearchVeil(props: r<{ page: ColorValue }>) {
  const theme = useTheme();
  const bar = useContext(HeaderHeightContext) ?? 0;
  const field = searchRoom(useWindowDimensions().fontScale);
  const length = theme.layout.headerEdgeFade;
  const count = Math.max(1, Math.floor(length / BAND));
  if (bar < field) return null;
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{ position: "absolute", top: bar - field, left: 0, right: 0 }}
    >
      <View style={{ height: field, backgroundColor: props.page }} />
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
