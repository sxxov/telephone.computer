import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { Avatar } from "../../../ui/components/Avatar";
import { Badge } from "../../../ui/components/Badge";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { LIST } from "../../../ui/theme/expressive";
import type { Theme } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";
import { badgeCap, formatTimeOrDay } from "../../../lib/format";
import { chatTitle, labelMain } from "../../../lib/names";
import { networkLabel } from "../../../lib/network";
import { previewText } from "../format";
import type { ChatListRow } from "../merge";

/**
 * A chat's avatar in the list: 52 points on iOS; on Android the 56 dp leading
 * image of Material's chat list (ui.md 1.10).
 */
const AVATAR_SIZE = { ios: 52, android: 56 } as const;

/** An iOS row is 76 points at the default text size, and grows with the text. */
const IOS_ROW = 76;

/**
 * What the list's avatar shows for a chat; a photo, if it has one, goes on
 * top. On Android a group chat's avatar takes Material 3 Expressive's 4-sided
 * cookie and a person's stays a circle (ui.md 1.10); iOS avatars are circles.
 */
export function avatarProps(row: r<ChatListRow>, platform: Theme["platform"]) {
  const { summary } = row;
  return {
    name: chatTitle(summary),
    seed: summary.chatKey,
    size: AVATAR_SIZE[platform],
    network: summary.network,
    shape: { role: summary.kind === "group" ? "group" : "person" },
    // Android: the badge's ring and the corners around a shaped photo are the list's own colour.
    ...(platform === "android" ? { ring: "backgroundList" as const } : {}),
  } as const;
}

export type ChatRowProps = {
  row: ChatListRow;
  now: number;
  disabled: boolean;
  onOpen: (row: r<ChatListRow>) => void;
  /** The chat's avatar with its photo; without it the row draws the initials. */
  avatar: ReactNode;
  /** Under the row, such as a switch to add the chat to a paid group. */
  accessory: ReactNode;
};

/**
 * The name line: the chat's name, with the lighter note and account after it,
 * and the time. iOS: a semibold name over a caption time. Android: the M3
 * list's titleMedium name, emphasized while the chat has unread messages, and
 * the time as the list's trailing text (bodyMedium, ui.md 1.10), emphasized
 * and in the accent while unread.
 */
function NameLine(props: r<{ row: ChatListRow; now: number }>) {
  const ios = useTheme().platform === "ios";
  const { summary, accountLabel } = props.row;
  const unread = summary.unreadCount > 0;
  const title = chatTitle(summary);
  const time =
    summary.lastEvent === null
      ? ""
      : formatTimeOrDay(summary.lastEvent.sentAt, { now: props.now });
  return (
    <View style={styles.line}>
      <View style={styles.grow}>
        <Text role="headline" strong={ios || unread} numberOfLines={1}>
          {summary.titleNote === null || summary.title === null
            ? title
            : labelMain({ text: summary.title, note: summary.titleNote })}
          {summary.titleNote !== null && (
            <Text role="body" color="mutedForeground">
              {` ${summary.titleNote}`}
            </Text>
          )}
          {accountLabel !== null && (
            <Text role="body" color="mutedForeground">
              {` · ${accountLabel}`}
            </Text>
          )}
        </Text>
      </View>
      <Text
        role={ios ? "caption" : "callout"}
        strong={!ios && unread}
        color={unread ? "primary" : "mutedForeground"}
      >
        {time}
      </Text>
    </View>
  );
}

/**
 * The preview line: who spoke last in a group chat, the message, and the
 * unread count. The message is the secondary colour on both platforms (on
 * Android M3's supporting text, bodyMedium in onSurfaceVariant, ui.md 1.10);
 * iOS sets a group's sender in the label colour, Android keeps the whole line
 * one grey.
 */
function PreviewLine(props: r<{ row: ChatListRow }>) {
  const ios = useTheme().platform === "ios";
  const { summary } = props.row;
  return (
    <View style={[styles.line, styles.second]}>
      <View style={styles.grow}>
        <Text role="callout" color="mutedForeground" numberOfLines={1}>
          {summary.lastSender !== null && (
            <Text role="callout" color={ios ? "foreground" : "mutedForeground"}>
              {`${summary.lastSender}: `}
            </Text>
          )}
          {previewText(summary.lastEvent)}
        </Text>
      </View>
      <Badge count={summary.unreadCount} />
    </View>
  );
}

/** The newest message as the preview line shows it, and its time: what VoiceOver adds to a row. */
function newestLabel(row: r<ChatListRow>, now: number): string[] {
  const { summary } = row;
  if (summary.lastEvent === null) return [];
  const sender = summary.lastSender === null ? "" : `${summary.lastSender}: `;
  return [
    `${sender}${previewText(summary.lastEvent)}`,
    formatTimeOrDay(summary.lastEvent.sentAt, { now }),
  ];
}

/**
 * What a screen reader says: the name, the network, the account if named, the
 * unread count. VoiceOver reads the row as one element, so on iOS the newest
 * message and its time follow (DR-09: the row said nothing of them).
 */
function rowLabel(row: r<ChatListRow>, now: number, ios: boolean): string {
  const { summary, accountLabel } = row;
  return [
    chatTitle(summary),
    networkLabel(summary.network),
    ...(accountLabel === null ? [] : [accountLabel]),
    ...(summary.unreadCount > 0
      ? [`${badgeCap(summary.unreadCount)} unread`]
      : []),
    ...(ios ? newestLabel(row, now) : []),
  ].join(", ");
}

/**
 * The row's box. iOS: 76 points, the text from the avatar's top. Android: the
 * M3 Expressive chat list, full bleed on the page (ui.md 1.10): the 56 dp
 * avatar, 12 dp to the text, 16 dp at the sides, 10 dp above and below, at
 * least 72 dp tall and growing with the text.
 */
function rowBox(theme: r<Theme>) {
  const ios = theme.platform === "ios";
  return {
    minHeight: ios ? IOS_ROW : LIST.twoLine,
    flexDirection: "row",
    alignItems: ios ? "flex-start" : "center",
    gap: ios ? theme.space.md : LIST.between,
    paddingHorizontal: theme.space.lg,
    paddingVertical: ios ? theme.space.md : LIST.vertical,
  } as const;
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
        accessibilityLabel={rowLabel(props.row, props.now, ios)}
        disabled={props.disabled}
        onPress={() => props.onOpen(props.row)}
        {...pressFeedback(theme, rowBox(theme), { row: true })}
      >
        {props.avatar ?? <Avatar {...avatarProps(props.row, theme.platform)} />}
        <View
          style={[styles.text, ios ? { paddingTop: theme.space.xs } : null]}
        >
          <NameLine row={props.row} now={props.now} />
          <PreviewLine row={props.row} />
        </View>
        {ios && (
          <View
            {...HIDDEN}
            style={[
              styles.separator,
              {
                left: theme.size.inset.avatar,
                backgroundColor: theme.tokens.border,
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
