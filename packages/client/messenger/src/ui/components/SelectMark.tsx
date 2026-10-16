import { View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";

/** The rings and glyphs by platform: a round check on iOS, Material's rounded square on Android. */
const IOS = { size: 24, radius: 12, glyph: 16 } as const;
const ANDROID = { size: 20, radius: 4, glyph: 14 } as const;
/** How thick the unchecked outline is. */
const RING = 2;

export type SelectMarkProps = { checked: boolean };

/**
 * The check at the end of a selectable row: filled tint with a Check icon when
 * on, an empty outline when off. It is decoration: the row says whether it is
 * selected. The outline is a smaller fill laid on a larger one, so it takes no
 * border.
 */
export function SelectMark(props: r<SelectMarkProps>) {
  const theme = useTheme();
  const shape = theme.platform === "ios" ? IOS : ANDROID;
  const box = {
    width: shape.size,
    height: shape.size,
    borderRadius: shape.radius,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  if (props.checked)
    return (
      <View {...HIDDEN} style={[box, { backgroundColor: theme.colors.tint }]}>
        <Icon name="check" size={shape.glyph} color="onTint" />
      </View>
    );
  return (
    <View
      {...HIDDEN}
      style={[box, { backgroundColor: theme.colors.labelSecondary }]}
    >
      <View
        style={{
          width: shape.size - 2 * RING,
          height: shape.size - 2 * RING,
          borderRadius: shape.radius - RING,
          backgroundColor: theme.colors.surface,
        }}
      />
    </View>
  );
}
