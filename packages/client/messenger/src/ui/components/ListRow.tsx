import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { TokenName, Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { Badge } from "./Badge";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { SelectMark } from "./SelectMark";
import { Text } from "./Text";

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /** A short tinted label on the subtitle line, such as "This device". */
  chip?: string;
  /** A short value on the trailing side, such as "On" or "12". */
  value?: string;
  /** An icon tile or an avatar. */
  leading?: ReactNode;
  /** Something that takes its own touches, such as a button; not a toggle (see ToggleRow). */
  trailing?: ReactNode;
  chevron?: boolean;
  destructive?: boolean;
  /** An action in the tint colour, such as "Link a chat app". */
  tinted?: boolean;
  /** A person or profile row: a semibold title over a 15 pt subtitle, as tall as a chat row. */
  prominent?: boolean;
  disabled?: boolean;
  /**
   * A row that is picked or not, such as a chat to share: a check mark at its
   * end, and a checkbox to a screen reader. The row's press toggles it.
   */
  selected?: boolean;
  /** Without it the row is plain information. */
  onPress?: () => void;
  /** What a screen reader says; by default title, subtitle and value. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

function titleColor(props: r<ListRowProps>): TokenName {
  if (props.disabled === true) return "disabledForeground";
  if (props.destructive === true) return "destructive";
  return props.tinted === true ? "primary" : "foreground";
}

function minHeight(theme: r<Theme>, props: r<ListRowProps>): number {
  if (props.prominent === true) return theme.size.rowProminent;
  const twoLines = props.subtitle !== undefined || props.chip !== undefined;
  return twoLines ? theme.size.rowTall : theme.size.row;
}

/** A row in a ListGroup. It draws no background or border of its own. */
export function ListRow(props: r<ListRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const disabled = props.disabled === true;
  const prominent = props.prominent === true;
  const box = {
    minHeight: minHeight(theme, props),
    flexDirection: "row",
    alignItems: "center",
    gap: ios ? 14 : theme.space.lg,
    paddingHorizontal: theme.space.lg,
    paddingVertical: theme.space.sm,
  } as const;
  const label =
    props.accessibilityLabel ??
    [props.title, props.subtitle, props.chip, props.value]
      .filter((part: string | undefined) => part !== undefined)
      .join(", ");
  const content = (
    <>
      {props.leading}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text role={prominent ? "headline" : "body"} color={titleColor(props)}>
          {props.title}
        </Text>
        {props.subtitle !== undefined && (
          <Text
            role={prominent ? "callout" : "caption"}
            color="mutedForeground"
          >
            {props.subtitle}
          </Text>
        )}
        {props.chip !== undefined && (
          <Badge label={props.chip} layout={{ alignSelf: "flex-start" }} />
        )}
      </View>
      {props.value !== undefined && (
        <Text role="body" color="mutedForeground">
          {props.value}
        </Text>
      )}
      {props.trailing}
      {props.chevron === true && (
        <Icon name="forward" size={16} color="subtle" />
      )}
      {props.selected !== undefined && <SelectMark checked={props.selected} />}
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
      accessibilityRole={props.selected === undefined ? "button" : "checkbox"}
      accessibilityLabel={label}
      {...(props.accessibilityHint === undefined
        ? {}
        : { accessibilityHint: props.accessibilityHint })}
      accessibilityState={{
        disabled,
        ...(props.selected === undefined ? {} : { checked: props.selected }),
      }}
      disabled={disabled}
      onPress={props.onPress}
      {...pressFeedback(theme, box, { row: true })}
    >
      {content}
    </Pressable>
  );
}
