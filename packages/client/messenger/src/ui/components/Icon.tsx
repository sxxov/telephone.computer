import { View } from "react-native";
import { ICONS, type IconName } from "../icons";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";

/** The size of a glyph in a 44 pt button. */
export const ICON_SIZE = 22;

/** The design's stroke: 1.75 at every size. */
const STROKE_WIDTH = 1.75;

export type IconProps = {
  name: IconName;
  size?: number;
  color?: ColorRole;
  /** What the glyph says on its own; without it the glyph is decoration. */
  label?: string;
};

/** A Lucide icon, in the theme's colour, from a semantic name. */
export function Icon(props: r<IconProps>) {
  const theme = useTheme();
  const Glyph = ICONS[props.name];
  const size = props.size ?? ICON_SIZE;
  return (
    <View
      {...(props.label === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: props.label,
          })}
      style={{ width: size, height: size }}
    >
      <Glyph
        size={size}
        strokeWidth={STROKE_WIDTH}
        color={theme.colors[props.color ?? "label"]}
      />
    </View>
  );
}
