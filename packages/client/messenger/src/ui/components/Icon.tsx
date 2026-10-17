import { SymbolView } from "expo-symbols";
import { useWindowDimensions, View } from "react-native";
import { FONT_SCALE_MAX_COMPACT } from "../../limits";
import { ICONS, type IconName } from "../icons";
import type { TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";

/** The size of a glyph in a 44 pt button, at the default text size. */
export const ICON_SIZE = 22;

export type IconProps = {
  name: IconName;
  /** The size at the default text size; the glyph grows with large text. */
  size?: number;
  color?: TokenName;
  /** What the glyph says on its own; without it the glyph is decoration. */
  label?: string;
};

/**
 * A symbol in the theme's colour, from a semantic name: an SF Symbol on iOS
 * and a Material Symbol on Android.
 *
 * It follows the text size the way text does, but stops at the cap of the
 * compact text roles because the boxes around icons are fixed (limits.ts), and
 * it never draws smaller than the size asked for.
 */
export function Icon(props: r<IconProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const box = Math.round(
    (props.size ?? ICON_SIZE) *
      Math.min(Math.max(fontScale, 1), FONT_SCALE_MAX_COMPACT),
  );
  // iOS draws the symbol to fit its frame. Android draws a Material Symbol as a
  // text glyph, which React Native grows by the system font scale on its own,
  // so it is asked for the size that comes out as `box`.
  const requested = theme.platform === "android" ? box / fontScale : box;
  return (
    <View
      {...(props.label === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: props.label,
          })}
      style={{ width: box, height: box }}
    >
      <SymbolView
        name={ICONS[props.name]}
        size={requested}
        style={{ width: box, height: box }}
        tintColor={theme.tokens[props.color ?? "foreground"]}
      />
    </View>
  );
}
