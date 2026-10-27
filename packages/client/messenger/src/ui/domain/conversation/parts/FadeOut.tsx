import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { COLOR_ROLES } from "../../../theme/colors";
import { useTheme } from "../../../theme/useTheme";
import { HIDDEN } from "../../../primitives/a11y";

/** The gradient's id inside its own drawing. */
const FADE = "fade";

/**
 * The one fade the owner asked for (C137): a native linear gradient over what
 * it covers, clear down to `from` of its height (its middle by default), then
 * to the raised surface at the bottom, so the words above stay legible; drawn by the
 * platform's vector renderer (react-native-svg), not a CSS gradient. Both
 * stops are the surface's own colour, at opacity 0 and 1, so the fade never
 * passes through grey, and it follows light and dark with it. It takes
 * no touches and is hidden from screen readers. It fills its parent, which
 * sets how tall the fade is (the inline group's second suggestion).
 */
export function FadeOut(props: r<{ from?: number }>) {
  const theme = useTheme();
  // iOS colours are dynamic or system colours, which the vector renderer
  // cannot draw (the fade was missing on iOS, DR-09), so it takes the
  // plain value the system draws in this appearance.
  const color =
    theme.platform === "ios"
      ? COLOR_ROLES.surface.conversation.bubble.ios[theme.scheme]
      : theme.color.surface.conversation.bubble;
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
          <Stop offset={props.from ?? 0.5} stopColor={color} stopOpacity={0} />
          <Stop offset="1" stopColor={color} stopOpacity={1} />
        </LinearGradient>
      </Defs>
      <Path d="M0 0H1V1H0Z" fill={`url(#${FADE})`} />
    </Svg>
  );
}
