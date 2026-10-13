import { Pressable, StyleSheet, Text, View } from "react-native";
import { messageText, networkLabel, timeLabel } from "../../chats/format";
import type { SearchRow } from "../merge";

export type SearchResultRowProps = {
  row: SearchRow;
  now: number;
  onOpen: (row: r<SearchRow>) => void;
};

/** One matching message: its chat, network and send time, then its text. */
export function SearchResultRow(props: r<SearchResultRowProps>) {
  const { match, network } = props.row;
  const chat = match.title ?? match.conversationId;
  const source = networkLabel(network);
  const sent = timeLabel(match.event.sentAt, props.now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${chat}, ${source}${sent === "" ? "" : `, ${sent}`}`}
      accessibilityHint="Opens the chat"
      onPress={() => props.onOpen(props.row)}
      style={styles.row}
    >
      <View style={styles.line}>
        <Text numberOfLines={1} style={styles.title}>
          {chat}
        </Text>
        <Text style={styles.detail}>{sent}</Text>
      </View>
      <Text numberOfLines={1} style={styles.detail}>
        {source}
      </Text>
      <Text numberOfLines={2} style={styles.text}>
        {messageText(match.event)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    gap: 2,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "#c4ccd1",
  },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontSize: 17, fontWeight: "600", color: "#101820" },
  detail: { color: "#35454f", fontSize: 14 },
  text: { color: "#101820", fontSize: 15 },
});
