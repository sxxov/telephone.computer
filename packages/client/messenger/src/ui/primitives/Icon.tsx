import { SymbolView } from "expo-symbols";
import { useWindowDimensions, View } from "react-native";
import { HIDDEN } from "./a11y";
import { ICONS, heroFit, opticalFit, type IconName } from "../icons";
import { useTheme } from "../theme/useTheme";
import { iconMetrics, iconWeight, type IconSize } from "./iconSize";
import { toneColor, useControlState, type IconTone } from "./tone";

export type IconProps = {
  name: IconName;
  /**
   * The size role (ui-library.md §5.5, §0 R-11, C142). Beside words, the role
   * named for their type style (`body`, `supporting`, `caption`, `micro`,
   * `button` in a labelled button, `smallButton` in a small button or a
   * chip): the glyph is 1em of those words. On its own, `iconButton`,
   * `iconButtonSmall`, `row` or `hero`: one standalone size per platform. All
   * grow with the text. In the kit, a glyph inside an avatar takes the
   * avatar's role instead.
   */
  size: IconSize;
  /** A text tone, or `accent` and `warning` for a glyph that carries them. */
  tone?: IconTone;
  /** The glyph sits beside the strong weight of its words (a plan's glyph beside its semibold name): on iOS it takes the step above. */
  strong?: boolean;
  /**
   * iOS: a symbol wider than tall is drawn larger than its square, so its ink
   * is as high as `person`'s (`opticalFit`): the three plan glyphs, `person`,
   * `person.2` and `briefcase`, side by side beside their names (AD4-5). Only
   * for them: among other symbols, a fitted one outsizes its neighbours in
   * every column it shares (AD5-2), so every other symbol keeps its natural size.
   */
  matched?: boolean;
  /** What the glyph says on its own; without it the glyph is decoration. */
  accessibilityLabel?: string;
};

/**
 * A symbol from a semantic name at a size role: an SF Symbol on iOS, a
 * Material Symbol on Android, drawn at the role's size at the text size now on
 * the device (`iconMetrics`). It is centred in a square of its size, so a
 * rounding of the glyph never shifts it. Beside words on iOS it takes their
 * weight (`iconWeight`). Inside a disabled control it takes the one disabled
 * colour (DC-30). Every symbol is drawn at its natural size in the square it
 * is asked for, but the plan glyphs, which are `matched` (AD5-2).
 */
export function Icon(props: r<IconProps>) {
  const theme = useTheme();
  const { disabled } = useControlState();
  const { fontScale } = useWindowDimensions();
  const { box, requested } = iconMetrics(theme, props.size, fontScale);
  const weight = iconWeight(theme, props.size, props.strong === true);
  // A matched wide symbol is drawn larger than its square, so its ink is as high as a narrow one's (AD4-5); it overflows the square sideways, centred.
  // A hero's wide symbol takes a smaller step, so it reads as large as the hero beside it (main-r5-merge-1).
  const fit =
    theme.platform === "ios" && typeof props.size === "string"
      ? props.matched === true
        ? opticalFit(props.name)
        : props.size === "hero"
          ? heroFit(props.name)
          : 1
      : 1;
  return (
    <View
      {...(props.accessibilityLabel === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: props.accessibilityLabel,
          })}
      style={{
        width: box,
        height: box,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <SymbolView
        name={ICONS[props.name]}
        size={requested * fit}
        {...(weight === undefined ? {} : { weight })}
        style={{
          width: box * fit,
          height: box * fit,
          alignItems: "center",
          justifyContent: "center",
        }}
        tintColor={toneColor(theme, props.tone, disabled)}
      />
    </View>
  );
}
