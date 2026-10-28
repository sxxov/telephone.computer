import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { HIDDEN } from "../../../primitives/a11y";
import { COLOR_ROLES } from "../../../theme/colors";
import { COMPOSER } from "../../../theme/composer";
import { useTheme } from "../../../theme/useTheme";

/** The gradient's id inside its own drawing. */
const RAMP = "ramp";

/**
 * The conversation's bottom edge on iOS (OWN-2, T16): the timeline reaches the
 * page's own tone at the top of the highest glass shape of the composer (the
 * strip when it is up, the field otherwise) and stays that tone down to the
 * screen's bottom, so no word is legible behind any glass shape or in the gap
 * between two. It ramps only over the 24 pt above that edge: an even ramp over
 * the whole dock (the system's soft edge alone) leaves the glass in its clear
 * part, where words read through it. `edge` is the glass's top, measured down
 * from the top of the box this fills; the box reaches the screen's bottom.
 * `still` draws no ramp, only the tone from the edge down: the reply sheet is up,
 * and the page above it is under the modal scrim, which starts above the sheet's top,
 * so a ramp there would be the one lit band over the dim (UL-71-PUSH-1). The ramp stays
 * mounted and is made clear, so it leaves and comes back in the same native update as the
 * scrim does: taking its view away showed it for one frame after the dim had come in
 * (UL-71-PUSH-3 frames, the sheet's opening).
 */
export function PageFade(props: r<{ edge: number; still?: boolean }>) {
  const theme = useTheme();
  const { ramp } = COMPOSER.ios;
  // iOS colours are dynamic, which the vector renderer cannot draw: it takes the plain value of this appearance.
  const page = COLOR_ROLES.surface.conversation.canvas.ios[theme.scheme];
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
          opacity: props.still === true ? 0 : 1,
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
