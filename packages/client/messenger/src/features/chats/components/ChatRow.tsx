import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { labelMain } from "../../conversation/senders";
import { networkLabel, previewText, timeLabel, unreadLabel } from "../format";
import type { ChatListRow } from "../merge";

export type ChatRowProps = {
  row: ChatListRow;
  now: number;
  disabled: boolean;
  onOpen: (row: r<ChatListRow>) => void;
  accessory: ReactNode;
};

/** One chat: title, source network and account, newest message, unread. */
export function ChatRow(props: r<ChatRowProps>) {
  const { summary } = props.row;
  const title = summary.title ?? summary.conversationId;
  const source = networkLabel(summary.network);
  const unread = summary.unreadCount;
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${source}${unread > 0 ? `, ${unreadLabel(unread)} unread` : ""}`}
        disabled={props.disabled}
        onPress={() => props.onOpen(props.row)}
        style={styles.main}
      >
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.title}>
            {summary.titleNote === null || summary.title === null
              ? title
              : labelMain({ text: summary.title, note: summary.titleNote })}
            {summary.titleNote !== null && (
              <Text style={styles.note}> {summary.titleNote}</Text>
            )}
          </Text>
          <Text style={styles.detail}>
            {summary.lastEvent === null
              ? ""
              : timeLabel(summary.lastEvent.sentAt, props.now)}
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.detail}>
          {props.row.accountLabel === null
            ? source
            : `${source} · ${props.row.accountLabel}`}
        </Text>
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.preview}>
            {previewText(summary.lastEvent)}
          </Text>
          {unread > 0 && (
            <Text style={styles.badge}>{unreadLabel(unread)}</Text>
          )}
        </View>
      </Pressable>
      {props.accessory}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#c4ccd1",
  },
  main: { minHeight: 44, gap: 2 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontSize: 17, fontWeight: "600", color: "#101820" },
  note: { color: "#5b6b75", fontWeight: "400" },
  detail: { color: "#35454f", fontSize: 14 },
  preview: { flex: 1, color: "#101820", fontSize: 15 },
  badge: {
    minWidth: 24,
    paddingHorizontal: 6,
    borderRadius: 12,
    overflow: "hidden",
    textAlign: "center",
    color: "#ffffff",
    backgroundColor: "#204d75",
    fontSize: 13,
  },
});
