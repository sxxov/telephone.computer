import { Pressable, View } from "react-native";
import type { IconName } from "../icons";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { Chip } from "./Chip";
import { Icon } from "./Icon";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The glyph beside an action's label, and the chevron of a row that opens something. */
const GLYPH = 22;
const CHEVRON = 14;

export type ActionRowProps = {
  /** The visible words: "Reply", or a memory's text. */
  label: string;
  /** The action's glyph: at the trailing side on iOS, at the leading side on Android. */
  icon?: IconName;
  /** `tint` marks the action the screen wants (Remember this); `destructive` is red. */
  tone?: "default" | "tint" | "destructive";
  /** An owner chip after the label, which then keeps to one line (a memory row). */
  chip?: { label: string; tone: "tint" | "neutral" };
  /** A trailing chevron: the row opens something (a memory's sources). */
  chevron?: boolean;
  onPress: () => void;
  /** What a screen reader says in place of the label and chip. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

function colorOf(tone: ActionRowProps["tone"]): ColorRole {
  if (tone === "destructive") return "destructive";
  return tone === "tint" ? "tint" : "label";
}

/**
 * One row of an ActionMenu: a touch target high, a 17 pt label with its glyph; or, with a
 * chip, a 15 pt one-line label, the chip and a chevron, 48 pt high. It shows
 * a highlight (iOS) or ripples (Android) while pressed.
 */
export function ActionRow(props: r<ActionRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const color = colorOf(props.tone);
  const memory = props.chip !== undefined;
  const glyph = props.icon !== undefined && (
    <Icon name={props.icon} size={GLYPH} color={color} />
  );
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={
        props.accessibilityLabel ??
        (props.chip === undefined
          ? props.label
          : `${props.label}. ${props.chip.label}`)
      }
      {...(props.accessibilityHint === undefined
        ? {}
        : { accessibilityHint: props.accessibilityHint })}
      onPress={props.onPress}
      {...pressFeedback(
        theme,
        {
          minHeight: memory ? theme.size.hit + 4 : theme.size.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: memory ? theme.space.sm : theme.space.md,
          paddingLeft: theme.space.lg,
          paddingRight: memory ? theme.space.md : theme.space.lg,
        },
        { row: true },
      )}
    >
      {!ios && glyph}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          role={memory ? "callout" : "body"}
          strong={props.tone === "tint"}
          color={color}
          {...(memory ? { numberOfLines: 1 } : {})}
        >
          {props.label}
        </Text>
      </View>
      {props.chip !== undefined && (
        <Chip
          label={props.chip.label}
          tone={props.chip.tone}
          strong={props.chip.tone === "tint"}
        />
      )}
      {props.chevron === true && (
        <Icon name="forward" size={CHEVRON} color="labelTertiary" />
      )}
      {ios && glyph}
    </Pressable>
  );
}
