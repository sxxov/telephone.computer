import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { HIDDEN } from "../../../ui/components/a11y";
import type { TokenName } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";

/** The gradient's id inside its own drawing. */
const FADE = "fade";

/**
 * The one fade the owner asked for (C137): a native linear gradient over what
 * it covers, clear at the top to a surface token at the bottom, drawn by the
 * platform's vector renderer (react-native-svg), not a CSS gradient. Both
 * stops are the token's own colour, at opacity 0 and 1, so the fade never
 * passes through grey, and it follows light and dark with the token. It takes
 * no touches and is hidden from screen readers. DR-08 can fold it into the
 * kit.
 */
export function FadeOut(props: r<{ to: TokenName }>) {
  const color = useTheme().tokens[props.to];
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
          <Stop offset="0" stopColor={color} stopOpacity={0} />
          <Stop offset="0.85" stopColor={color} stopOpacity={1} />
        </LinearGradient>
      </Defs>
      <Path d="M0 0H1V1H0Z" fill={`url(#${FADE})`} />
    </Svg>
  );
}
