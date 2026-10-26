import { View } from "react-native";
import { badgeCap } from "../../lib/format/badge";
import { HIDDEN } from "../primitives/a11y";
import { Text } from "../primitives/Text";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";

export type BadgeProps = {
  /** New things; nothing is drawn for none. */
  count: number;
  /** Say what the count means when nothing around it does: "3 unread". */
  accessibilityLabel?: string;
};

/**
 * A count of new things: the number on the accent in a capsule, capped at the
 * native count's limit ("99+", `badgeCap`), and nothing for none. Counts
 * only: a word in a pill is a `Chip`. It grows with the text. The parent
 * usually says what it counts, so it is hidden from screen readers unless it
 * is given a label.
 */
export function Badge(props: r<BadgeProps>) {
  const theme = useTheme();
  if (props.count <= 0) return null;
  const count = marks(theme).count;
  return (
    <View
      {...(props.accessibilityLabel === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "text",
            accessibilityLabel: props.accessibilityLabel,
          })}
      style={{
        minWidth: count.height,
        minHeight: count.height,
        paddingHorizontal: count.padding,
        borderRadius: theme.radius.control,
        backgroundColor: theme.color.accent.fill,
        alignItems: "center",
        justifyContent: "center",
        alignSelf: "flex-start",
      }}
    >
      <Text textStyle="micro" tone="onAccent" strong lines={1}>
        {badgeCap(props.count)}
      </Text>
    </View>
  );
}
