import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { Text } from "./Text";

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /** A short value on the trailing side, such as "On" or "12". */
  value?: string;
  /** An icon tile or an avatar. */
  leading?: ReactNode;
  /** Something that takes its own touches, such as a button; not a toggle (see ToggleRow). */
  trailing?: ReactNode;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  /** Without it the row is plain information. */
  onPress?: () => void;
  /** What a screen reader says; by default title, subtitle and value. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

/** A row in a ListGroup. It draws no background or border of its own. */
export function ListRow(props: r<ListRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const disabled = props.disabled === true;
  const box = {
    minHeight:
      props.subtitle === undefined ? theme.size.row : theme.size.rowTall,
    flexDirection: "row",
    alignItems: "center",
    gap: ios ? 14 : theme.space.lg,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  } as const;
  const label =
    props.accessibilityLabel ??
    [props.title, props.subtitle, props.value]
      .filter((part: string | undefined) => part !== undefined)
      .join(", ");
  const content = (
    <>
      {props.leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          role="body"
          color={
            disabled
              ? "disabledLabel"
              : props.destructive === true
                ? "destructive"
                : "label"
          }
        >
          {props.title}
        </Text>
        {props.subtitle !== undefined && (
          <Text role="caption" color="labelSecondary">
            {props.subtitle}
          </Text>
        )}
      </View>
      {props.value !== undefined && (
        <Text role="body" color="labelSecondary">
          {props.value}
        </Text>
      )}
      {props.trailing}
      {props.chevron === true && (
        <Icon name="forward" size={16} color="labelTertiary" />
      )}
    </>
  );
  if (props.onPress === undefined)
    return (
      <View
        accessible={props.trailing === undefined}
        accessibilityLabel={label}
        style={box}
      >
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...(props.accessibilityHint === undefined
        ? {}
        : { accessibilityHint: props.accessibilityHint })}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={props.onPress}
      {...pressFeedback(theme, box)}
    >
      {content}
    </Pressable>
  );
}
