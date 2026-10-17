import { Pressable } from "react-native";
import { useTheme } from "../theme/useTheme";
import { hitSlopFor } from "./hit";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";

/** The glyph's size; the touch area is padded to the platform minimum (44 pt, 48 dp) around it. */
const GLYPH = 20;

export type InfoButtonProps = {
  /** What it explains: "Why don't I see my contact?". */
  label: string;
  /** Whether the note it opens is showing. */
  expanded: boolean;
  onPress: () => void;
};

/** A small Info icon that shows or hides a note beside it. */
export function InfoButton(props: r<InfoButtonProps>) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.expanded }}
      hitSlop={hitSlopFor(theme, { width: GLYPH, height: GLYPH })}
      onPress={props.onPress}
      {...pressFeedback(theme, {
        width: GLYPH,
        height: GLYPH,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <Icon name="info" size={GLYPH} color="tint" />
    </Pressable>
  );
}
