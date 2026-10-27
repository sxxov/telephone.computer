import type { ColorValue } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { HIDDEN } from "../../primitives/a11y";

/** The gradient's id inside its own drawing. */
const FADE = "edge";

/**
 * Where a list ends under a bottom area, Android (AD0-104): the page's own
 * colour, clear at the top and whole at the bottom, over the last of the
 * content, so rows dissolve into the area instead of being cut through by its
 * edge, as a Material list fades under a bottom bar. It is drawn by the
 * platform's vector renderer (as the suggestion's fade is), not a CSS
 * gradient; it takes no touches, is hidden from screen readers, and fills its
 * parent, which sets how tall the fade is.
 */
export function EdgeFadeAndroid(props: r<{ color: ColorValue }>) {
  return (
    <Svg
      {...HIDDEN}
      pointerEvents="none"
      width="100%"
      height="100%"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
    >
      <Defs>
        <LinearGradient id={FADE} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={String(props.color)} stopOpacity={0} />
          <Stop offset="1" stopColor={String(props.color)} stopOpacity={1} />
        </LinearGradient>
      </Defs>
      <Path d="M0 0H1V1H0Z" fill={`url(#${FADE})`} />
    </Svg>
  );
}
