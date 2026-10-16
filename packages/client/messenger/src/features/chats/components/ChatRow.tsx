import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { Avatar } from "../../../ui/components/Avatar";
import { Badge } from "../../../ui/components/Badge";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { labelMain } from "../../conversation/senders";
import { networkLabel, previewText, timeLabel, unreadLabel } from "../format";
import type { ChatListRow } from "../merge";

/** A chat's avatar is 52 points wide in the list. */
const AVATAR_SIZE = 52;

/** What the list's avatar shows for a chat; a photo, if it has one, goes on top. */
export function avatarProps(row: r<ChatListRow>) {
  const { summary } = row;
  return {
    name: summary.title ?? summary.conversationId,
    seed: summary.chatKey,
    size: AVATAR_SIZE,
    network: summary.network,
  } as const;
}

export type ChatRowProps = {
  row: ChatListRow;
  now: number;
  disabled: boolean;
  onOpen: (row: r<ChatListRow>) => void;
  /** The chat's avatar with its photo; without it the row draws the initials. */
  avatar: ReactNode;
  /** The sender's name that leads a group chat's preview, if it has one. */
  sender: string | null;
  /** Under the row, such as a switch to add the chat to a paid group. */
  accessory: ReactNode;
};

/** The name line: the chat's name, with the lighter note and account after it, and the time. */
function NameLine(props: r<{ row: ChatListRow; now: number }>) {
  const ios = useTheme().platform === "ios";
  const { summary, accountLabel } = props.row;
  const unread = summary.unreadCount > 0;
  const title = summary.title ?? summary.conversationId;
  const time =
    summary.lastEvent === null
      ? ""
      : timeLabel(summary.lastEvent.sentAt, props.now);
  return (
    <View style={styles.line}>
      <View style={styles.grow}>
        <Text role="headline" strong numberOfLines={1}>
          {summary.titleNote === null || summary.title === null
            ? title
            : labelMain({ text: summary.title, note: summary.titleNote })}
          {summary.titleNote !== null && (
            <Text role="body" color="labelSecondary">
              {` ${summary.titleNote}`}
            </Text>
          )}
          {accountLabel !== null && (
            <Text role="body" color="labelSecondary">
              {` · ${accountLabel}`}
            </Text>
          )}
        </Text>
      </View>
      <Text
        role="caption"
        strong={!ios && unread}
        color={unread ? "tint" : "labelSecondary"}
      >
        {time}
      </Text>
    </View>
  );
}

/** The preview line: who spoke last in a group chat, the message, and the unread count. */
function PreviewLine(props: r<{ row: ChatListRow; sender: string | null }>) {
  const ios = useTheme().platform === "ios";
  const { summary } = props.row;
  return (
    <View style={[styles.line, styles.second]}>
      <View style={styles.grow}>
        <Text
          role="callout"
          color={ios || summary.unreadCount === 0 ? "labelSecondary" : "label"}
          numberOfLines={1}
        >
          {props.sender !== null && (
            <Text role="callout" color="label">
              {`${props.sender}: `}
            </Text>
          )}
          {previewText(summary.lastEvent)}
        </Text>
      </View>
      <Badge count={summary.unreadCount} />
    </View>
  );
}

/** What a screen reader says: the name, the network, the account if named, the unread count. */
function rowLabel(row: r<ChatListRow>): string {
  const { summary, accountLabel } = row;
  return [
    summary.title ?? summary.conversationId,
    networkLabel(summary.network),
    ...(accountLabel === null ? [] : [accountLabel]),
    ...(summary.unreadCount > 0
      ? [`${unreadLabel(summary.unreadCount)} unread`]
      : []),
  ].join(", ");
}

/**
 * One chat: the avatar with its network, the name, the newest message and its
 * time, and the unread count. The row is one button; its avatar is decoration.
 */
export function ChatRow(props: r<ChatRowProps>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={rowLabel(props.row)}
        disabled={props.disabled}
        onPress={() => props.onOpen(props.row)}
        {...pressFeedback(theme, {
          minHeight: 76,
          flexDirection: "row",
          alignItems: ios ? "flex-start" : "center",
          gap: ios ? theme.space.md : theme.space.lg,
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.md,
        })}
      >
        {props.avatar ?? <Avatar {...avatarProps(props.row)} />}
        <View
          style={[
            styles.text,
            ios
              ? { paddingTop: theme.space.xs }
              : { paddingRight: theme.space.sm },
          ]}
        >
          <NameLine row={props.row} now={props.now} />
          <PreviewLine row={props.row} sender={props.sender} />
        </View>
        {ios && (
          <View
            {...HIDDEN}
            style={[
              styles.separator,
              {
                left: theme.size.inset.avatar,
                backgroundColor: theme.colors.separator,
              },
            ]}
          />
        )}
      </Pressable>
      {props.accessory}
    </View>
  );
}

const styles = StyleSheet.create({
  text: { flex: 1, minWidth: 0 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  second: { marginTop: 2, minHeight: 22 },
  grow: { flex: 1, minWidth: 0 },
  separator: {
    position: "absolute",
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
  },
});
