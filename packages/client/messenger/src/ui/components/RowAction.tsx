import { Pressable } from "react-native";
import type { TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type RowActionProps = {
  /** The visible word: "Revoke", "Clear". */
  label: string;
  onPress: () => void;
  /** What a screen reader says, when the word alone is not enough: "Revoke iPhone 17". */
  accessibilityLabel?: string;
  destructive?: boolean;
  disabled?: boolean;
};

/**
 * A text button at the end of a list row (small button, 15 pt semibold): it
 * takes its own touches, so the row around it is not pressable. It is a full
 * touch target high and at least as wide, and its width follows a longer word.
 *
 * @deprecated Replaced by the kit's `Button` with `size="small"` (UL-11); features move with their screen cards, and UL-30 removes it.
 */
export function RowAction(props: r<RowActionProps>) {
  const theme = useTheme();
  const disabled = props.disabled === true;
  const color: TokenName = disabled
    ? "disabledForeground"
    : props.destructive === true
      ? "destructive"
      : "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={props.onPress}
      {...pressFeedback(theme, {
        height: theme.size.hit,
        // A short word ("Undo") is still a whole touch target wide.
        minWidth: theme.size.hit,
        paddingHorizontal: theme.space.md,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <Text role="callout" strong color={color} numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
}
