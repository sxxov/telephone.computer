import { NATIVE_UNREAD_COUNT_MAX } from "@common/contracts/limits";
import { StyleSheet, View } from "react-native";
import { withAlpha } from "../theme/color";
import type { ColorRole, Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import type { Layout } from "./layout";
import { Text } from "./Text";

type BadgeContent = { count: number } | { label: string };

export type BadgeProps = BadgeContent & {
  /** `compact` is the 16 pt corner badge on a tab. */
  size?: "regular" | "compact";
  /** Say what the badge means when nothing around it does. */
  accessibilityLabel?: string;
  layout?: Layout | undefined;
};

/** A count past the native cap reads "99+" rather than growing the badge. */
export function badgeCount(count: number): string {
  return count >= NATIVE_UNREAD_COUNT_MAX
    ? `${String(NATIVE_UNREAD_COUNT_MAX - 1)}+`
    : String(count);
}

type Look = {
  box: {
    minWidth: number | undefined;
    height: number;
    borderRadius: number;
    paddingHorizontal: number;
  };
  fill: string;
  color: ColorRole;
};

/** The box, fill and text colour of a count pill or a label chip. */
function lookOf(theme: r<Theme>, counted: boolean, compact: boolean): Look {
  const ios = theme.platform === "ios";
  if (counted) {
    const height = compact ? 16 : 22;
    return {
      box: {
        minWidth: height,
        height,
        borderRadius: height / 2,
        paddingHorizontal: compact ? 4 : 7,
      },
      fill: theme.colors.tint,
      color: "onTint",
    };
  }
  return {
    box: {
      minWidth: undefined,
      height: 20,
      borderRadius: 10,
      paddingHorizontal: 8,
    },
    fill: ios ? withAlpha(theme.colors.tint, 0.12) : theme.colors.tintContainer,
    color: ios ? "tint" : "onTintContainer",
  };
}

/**
 * An unread count (a tint pill) or a short tinted label such as "This
 * device". A count of zero draws nothing. The parent usually carries the
 * meaning, so the badge is hidden from screen readers unless it is given a
 * label.
 */
export function Badge(props: r<BadgeProps>) {
  const theme = useTheme();
  const counted = "count" in props;
  if (counted && props.count <= 0) return null;
  const compact = props.size === "compact";
  const look = lookOf(theme, counted, compact);
  return (
    <View
      {...(props.accessibilityLabel === undefined
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "text",
            accessibilityLabel: props.accessibilityLabel,
          })}
      style={[
        look.box,
        styles.center,
        { backgroundColor: look.fill },
        props.layout,
      ]}
    >
      <Text
        role={compact ? "micro" : "caption"}
        strong
        color={look.color}
        numberOfLines={1}
      >
        {counted ? badgeCount(props.count) : props.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
});
