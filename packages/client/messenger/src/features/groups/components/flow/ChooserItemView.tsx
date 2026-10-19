import { Pressable, StyleSheet, View } from "react-native";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Avatar } from "../../../../ui/components/Avatar";
import { pressFeedback } from "../../../../ui/components/press";
import { SelectMark } from "../../../../ui/components/SelectMark";
import { Text } from "../../../../ui/components/Text";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import {
  chatSubtitle,
  chatTitle,
  INDEX_ROOM,
  type ChooserItem,
} from "../../chooser";

/** The avatar's size in a chooser row. */
const AVATAR = 40;

/** A letter's header: a quiet title that sticks to the top of the list on Android. */
function LetterHeader(props: r<{ letter: string }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View
      style={{
        paddingHorizontal: theme.space.lg,
        paddingTop: theme.space.md,
        paddingBottom: theme.space.xs,
        backgroundColor: theme.tokens.backgroundList,
      }}
    >
      <Text
        role={ios ? "caption" : "callout"}
        strong
        color="mutedForeground"
        header
      >
        {props.letter}
      </Text>
    </View>
  );
}

type ChatRowProps = {
  row: ChatListRow;
  selected: boolean;
  disabled: boolean;
  onToggle: (row: r<ChatListRow>) => void;
};

/**
 * A chat as a row of the plain list, as the platform picks from a list: iOS
 * puts a check mark at the end of a picked row, Android draws Material's
 * checkbox symbols (a long list holds no native host per row). The row is the
 * control (a checkbox to a screen reader), and the mark is decoration that
 * takes no touch of its own.
 */
function ChatRow(props: r<ChatRowProps>) {
  const theme = useTheme();
  const { summary } = props.row;
  const title = chatTitle(props.row);
  const subtitle = chatSubtitle(props.row);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${title}, ${subtitle}`}
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => props.onToggle(props.row)}
      {...pressFeedback(
        theme,
        {
          minHeight: theme.size.rowTall,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.lg,
          paddingLeft: theme.space.lg,
          paddingRight: theme.space.sm + INDEX_ROOM,
          paddingVertical: theme.space.sm,
        },
        { row: true },
      )}
    >
      <Avatar
        name={title}
        seed={summary.chatKey}
        size={AVATAR}
        network={summary.network}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          role="body"
          color={props.disabled ? "disabledForeground" : "foreground"}
          numberOfLines={1}
        >
          {title}
        </Text>
        <Text role="caption" color="mutedForeground" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <SelectMark checked={props.selected} />
      {theme.platform === "ios" && (
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            left: theme.space.lg + AVATAR + theme.space.lg,
            right: 0,
            bottom: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: theme.tokens.border,
          }}
        />
      )}
    </Pressable>
  );
}

/** One item of the chooser's list: a letter's header, or a chat. */
export function ChooserItemView(
  props: r<{
    item: ChooserItem;
    isSelected: (chatKey: string) => boolean;
    disabled: boolean;
    onToggle: (row: r<ChatListRow>) => void;
  }>,
) {
  const { item } = props;
  if (item.kind === "letter") return <LetterHeader letter={item.letter} />;
  return (
    <ChatRow
      row={item.row}
      selected={props.isSelected(item.row.chatKey)}
      disabled={props.disabled}
      onToggle={props.onToggle}
    />
  );
}
