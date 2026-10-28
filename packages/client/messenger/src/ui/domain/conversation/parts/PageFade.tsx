import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { HIDDEN } from "../../../primitives/a11y";
import { COLOR_ROLES } from "../../../theme/colors";
import { COMPOSER } from "../../../theme/composer";
import { useTheme } from "../../../theme/useTheme";

/** The gradient's id inside its own drawing. */
const RAMP = "ramp";

/**
 * The conversation's edges on iOS: the bottom one, and with `side="top"` the same rule mirrored at the bar. The bottom edge (OWN-2, T16): the timeline reaches the
 * page's own tone at the top of the highest glass shape of the composer (the
 * strip when it is up, the field otherwise) and stays that tone down to the
 * screen's bottom, so no word is legible behind any glass shape or in the gap
 * between two. It ramps only over the 24 pt above that edge: an even ramp over
 * the whole dock (the system's soft edge alone) leaves the glass in its clear
 * part, where words read through it. `edge` is the glass's top, measured down
 * from the top of the box this fills; the box reaches the screen's bottom.
 */
export function PageFade(props: r<{ edge: number; side?: "top" }>) {
  const theme = useTheme();
  const { ramp } = COMPOSER.ios;
  // iOS colours are dynamic, which the vector renderer cannot draw: it takes the plain value of this appearance.
  const page = COLOR_ROLES.surface.conversation.canvas.ios[theme.scheme];
  if (props.side === "top")
    // The same rule at the top (OWN-2): the page's tone, whole, down to the bottom of the bar's glass shapes (`edge`, the
    // bar's height), ramping away over the 24 pt below it, so the bar's glass refracts only softened page and never
    // the black bubble or crisp words that scroll under it.
    return (
      <View
        pointerEvents="none"
        style={{ position: "absolute", top: 0, left: 0, right: 0 }}
      >
        <View
          style={{
            height: props.edge,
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
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
    >
      <Svg
        {...HIDDEN}
        width="100%"
        height={ramp}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: props.edge - ramp,
        }}
      >
        <Defs>
          <LinearGradient id={RAMP} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={page} stopOpacity={0} />
            <Stop offset="1" stopColor={page} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Path d="M0 0H1V1H0Z" fill={`url(#${RAMP})`} />
      </Svg>
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: props.edge,
          bottom: 0,
          backgroundColor: theme.color.surface.conversation.canvas,
        }}
      />
    </View>
  );
}
