import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { HIDDEN } from "../../../primitives/a11y";
import { COLOR_ROLES } from "../../../theme/colors";
import { COMPOSER } from "../../../theme/composer";
import { useTheme } from "../../../theme/useTheme";

/** The gradient's id inside its own drawing. */
const RAMP = "bar-ramp";

/**
 * The conversation's top edge on iOS (C147): the timeline is an inverted list, which React Native draws turned upside down, so
 * the system's soft scroll edge under the bar falls on the list's other edge and the page's own text ran crisp under the clock, the
 * title and the glass buttons. This is that edge, drawn here: the page's tone from the screen's top down to the bar's bottom, and
 * ramping to clear over `ramp` points below it, so no word is legible behind the bar's controls and the messages fade out as
 * they pass under it, as under the system's own bars. `header` is the bar's height (the status bar included).
 */
export function BarFade(props: r<{ header: number }>) {
  const theme = useTheme();
  const { ramp } = COMPOSER.ios;
  // iOS colours are dynamic, which the vector renderer cannot draw: it takes the plain value of this appearance.
  const page = COLOR_ROLES.surface.conversation.canvas.ios[theme.scheme];
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, left: 0, right: 0 }}
    >
      <View
        style={{
          height: props.header,
          backgroundColor: theme.color.surface.conversation.canvas,
        }}
      />
      <Svg
        {...HIDDEN}
        width="100%"
        height={ramp}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
      >
        <Defs>
          <LinearGradient id={RAMP} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={page} stopOpacity={1} />
            <Stop offset="1" stopColor={page} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Path d="M0 0H1V1H0Z" fill={`url(#${RAMP})`} />
      </Svg>
    </View>
  );
}
