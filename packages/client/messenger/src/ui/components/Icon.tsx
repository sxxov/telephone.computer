import { SymbolView } from "expo-symbols";
import { useWindowDimensions, View } from "react-native";
import { FONT_SCALE_MAX_COMPACT } from "../../limits";
import { ICONS, type IconName } from "../icons";
import { spForDp } from "../theme/fontScale";
import { IOS_SIZES } from "../theme/sizes";
import type { TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";

/**
 * @deprecated The size of a glyph in a 44 pt button, at the default text
 * size: iOS's `button` icon role. The kit's `Icon` takes a size role.
 */
export const ICON_SIZE = IOS_SIZES.icon.button.glyph;

export type IconProps = {
  name: IconName;
  /** The size at the default text size; the glyph grows with large text. */
  size?: number;
  color?: TokenName;
  /** What the glyph says on its own; without it the glyph is decoration. */
  label?: string;
};

/**
 * @deprecated Draw the kit's `Icon` (src/ui primitives), which takes a size
 * role and a tone; this numeric one stays until the screen cards move off it.
 *
 * A symbol in the theme's colour, from a semantic name: an SF Symbol on iOS
 * and a Material Symbol on Android, centred in a square box of its size.
 *
 * iOS: it follows the text size the way text does, but stops at the cap of
 * the compact text roles because the boxes around icons are fixed (limits.ts),
 * and it never draws smaller than the size asked for.
 *
 * Android: Material's icons are dp, so the box keeps its size at every font
 * size (ui.md 1.10). The symbol is a glyph of a font, which React Native sizes
 * in sp through the system's non-linear font scale, so it is asked for the sp
 * that comes out at the box (`spForDp`), and centred in the box so a rounding
 * of the glyph's line never shifts it.
 */
export function Icon(props: r<IconProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const size = props.size ?? ICON_SIZE;
  const android = theme.platform === "android";
  const box = android
    ? size
    : Math.round(
        size * Math.min(Math.max(fontScale, 1), FONT_SCALE_MAX_COMPACT),
      );
  const requested = android ? spForDp(box, fontScale) : box;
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
        style={{
          width: box,
          height: box,
          alignItems: "center",
          justifyContent: "center",
        }}
        tintColor={theme.tokens[props.color ?? "foreground"]}
      />
    </View>
  );
}
