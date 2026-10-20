import { Pressable, View } from "react-native";
import { chatTitle } from "../../../../lib/names";
import { networkLabel } from "../../../../lib/network";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Avatar } from "../../../../ui/components/Avatar";
import { pressFeedback } from "../../../../ui/components/press";
import { Text } from "../../../../ui/components/Text";
import { LIST } from "../../../../ui/theme/expressive";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";

/** M3's 40 dp leading avatar of a list item. */
const AVATAR = 40;

/** M3's disabled content opacity. */
const DISABLED = 0.38;

/** The row's supporting line: the chat app, and "Group" for a group chat; the chat the message is from says so. */
function forwardSupport(row: r<ChatListRow>, source: boolean): string {
  if (source) return "The message is from this chat";
  const app = networkLabel(row.summary.network);
  return row.summary.kind === "group" ? `Group · ${app}` : app;
}

/**
 * One chat to forward to on Android (DR-16, `c8e48280`, `5f1d769d`): an M3
 * two-line list item inside the page's one container, as Google Messages
 * lists its conversations: the 40 dp avatar in its shape (a group's the
 * 4-sided cookie) with no network badge, which made the icon read too big at
 * this size, the name in titleMedium and the chat app as supporting text in
 * onSurfaceVariant. The chat the message came from is shown disabled.
 */
export function ForwardChoice(
  props: r<{
    row: ChatListRow;
    disabled: boolean;
    source: boolean;
    onPick: () => void;
  }>,
) {
  const theme = useTheme();
  const { summary } = props.row;
  const title = chatTitle(summary);
  return (
    <View style={{ opacity: props.source ? DISABLED : 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Forward to ${title}`}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPick}
        {...pressFeedback(
          theme,
          {
            minHeight: LIST.twoLine,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.lg,
            paddingHorizontal: theme.space.lg,
            paddingVertical: LIST.vertical,
          },
          { row: true },
        )}
      >
        <Avatar
          name={title}
          seed={summary.chatKey}
          size={AVATAR}
          shape={{ role: summary.kind === "group" ? "group" : "person" }}
          ring="cardGrouped"
        />
        <View {...HIDDEN} style={{ flex: 1, minWidth: 0 }}>
          <Text role="headline" numberOfLines={1}>
            {title}
          </Text>
          <Text role="callout" color="mutedForeground" numberOfLines={1}>
            {forwardSupport(props.row, props.source)}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}
