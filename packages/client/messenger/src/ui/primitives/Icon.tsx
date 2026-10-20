import { SymbolView } from "expo-symbols";
import { useWindowDimensions, View } from "react-native";
import { HIDDEN } from "../components/a11y";
import { ICONS, type IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import { iconMetrics, type IconSize } from "./iconSize";
import { toneColor, useControlState, type IconTone } from "./tone";

export type IconProps = {
  name: IconName;
  /**
   * The size role (ui-library.md §5.5, §0 R-11): `inline` beside text, `row`
   * leading a row, `button` and `buttonSmall` in buttons, `chip` in a pill,
   * `hero` in a hero tile. The kit resolves each per platform convention. In
   * the kit, a glyph inside an avatar takes the avatar's role instead.
   */
  size: IconSize;
  /** A text tone, or `accent` and `warning` for a glyph that carries them. */
  tone?: IconTone;
  /** What the glyph says on its own; without it the glyph is decoration. */
  accessibilityLabel?: string;
};

/**
 * A symbol from a semantic name at a size role: an SF Symbol on iOS that
 * scales with its role's text style, a Material Symbol at 24 / 20 / 18 dp on
 * Android (`iconMetrics`). It is centred in a square of its size, so a
 * rounding of the glyph never shifts it. Inside a disabled control it takes
 * the one disabled colour (DC-30).
 */
export function Icon(props: r<IconProps>) {
  const theme = useTheme();
  const { disabled } = useControlState();
  const { fontScale } = useWindowDimensions();
  const { box, requested } = iconMetrics(theme, props.size, fontScale);
  return (
    <View
      {...(props.accessibilityLabel === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: props.accessibilityLabel,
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
        tintColor={toneColor(theme, props.tone, disabled)}
      />
    </View>
  );
}
