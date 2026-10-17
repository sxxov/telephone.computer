import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { Sizes } from "../theme/scale";
import type { Theme, TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The space between Android rows, as the chat list leaves it. */
export const ROW_GAP = 4;

/** Where an iOS divider starts: under the text, past what leads the row. */
export type DividerInset = keyof Sizes["inset"];

/**
 * The hairline under a row of a virtualized list on iOS, inset to the text, as
 * the chat list draws it. Android sets its rows apart by space, so it draws
 * none. It sits at the bottom of the row that holds it.
 */
export function RowDivider(props: r<{ inset: DividerInset }>) {
  const theme = useTheme();
  if (theme.platform !== "ios") return null;
  return (
    <View
      {...HIDDEN}
      style={{
        position: "absolute",
        right: 0,
        bottom: 0,
        left: theme.size.inset[props.inset],
        height: StyleSheet.hairlineWidth,
        backgroundColor: theme.tokens.border,
      }}
    />
  );
}

/** The space that sets the rows of a plain list apart on Android, the list's `ItemSeparatorComponent`. */
export function RowGap() {
  return <View style={{ height: ROW_GAP }} />;
}

export type PlainRowProps = {
  title: string;
  subtitle?: string;
  /** An icon, an avatar or a tile before the text. */
  leading?: ReactNode;
  /** A disclosure chevron: the row opens a page. */
  chevron?: boolean;
  /** An action, in the accent colour: "View all messages…". */
  tinted?: boolean;
  /** A person or chat: a semibold title over a 15 pt subtitle, as tall as a chat row. */
  prominent?: boolean;
  disabled?: boolean;
  /** The iOS divider under the row, starting this far in; none for the last row of a section. */
  divider?: DividerInset;
  onPress: () => void;
  /** What a screen reader says; by default the title and the subtitle. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

function titleColor(props: r<PlainRowProps>): TokenName {
  if (props.disabled === true) return "disabledForeground";
  return props.tinted === true ? "primary" : "foreground";
}

function minHeight(theme: r<Theme>, props: r<PlainRowProps>): number {
  if (props.prominent === true) return theme.size.rowProminent;
  return props.subtitle === undefined ? theme.size.row : theme.size.rowTall;
}

/**
 * One row of a virtualized list (search, memories, assignments, chats to
 * forward), the plain list the chat list is: full width on the page, the
 * platform's press feedback, a divider on iOS and no card around it. A short
 * static list is a native form instead, drawn by the platform.
 */
export function PlainRow(props: r<PlainRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const disabled = props.disabled === true;
  const prominent = props.prominent === true;
  const label =
    props.accessibilityLabel ??
    [props.title, props.subtitle]
      .filter((part: string | undefined) => part !== undefined)
      .join(", ");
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
      {...pressFeedback(
        theme,
        {
          minHeight: minHeight(theme, props),
          flexDirection: "row",
          alignItems: "center",
          gap: ios ? 14 : theme.space.lg,
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.sm,
        },
        { row: true },
      )}
    >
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
      </View>
      {props.chevron === true && (
        <Icon name="forward" size={16} color="subtle" />
      )}
      {props.divider !== undefined && <RowDivider inset={props.divider} />}
    </Pressable>
  );
}
