import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { messageText } from "../../chats/format";

// One single-line option preview: 16 pt text with its padding.
const OPTION_ROW_HEIGHT = 40;

type ReplySlotProps = {
  /** The target's actual replies, by explicit reply links, oldest first. */
  replies: readonly TimelineEvent[];
  /** The common suggestion options (C104); M2e reads them. */
  options: readonly string[];
};

/**
 * Below a replyable message: its actual replies first (C24), then the
 * suggestion slot, which keeps room for `SUGGESTION_OPTIONS` single-line
 * options at any font size, so late or fewer options never move the chat.
 */
export function ReplySlot(props: r<ReplySlotProps>) {
  const { fontScale } = useWindowDimensions();
  const rowHeight = OPTION_ROW_HEIGHT * fontScale;
  return (
    <View style={styles.slot}>
      {props.replies.length > 0 && (
        <View accessibilityLabel="Replies" style={styles.replies}>
          <Text style={styles.heading}>Replies</Text>
          {props.replies.map((reply: r<TimelineEvent>) => (
            <Text key={reply.sequence} numberOfLines={1} style={styles.reply}>
              {messageText(reply)}
            </Text>
          ))}
        </View>
      )}
      <View
        accessibilityLabel="Reply suggestions"
        style={[styles.options, { minHeight: SUGGESTION_OPTIONS * rowHeight }]}
      >
        {Array.from({ length: SUGGESTION_OPTIONS }, (_unused, index) => (
          <Text
            key={index}
            numberOfLines={1}
            style={[styles.option, { height: rowHeight }]}
          >
            {props.options[index] ?? ""}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { marginTop: 6, gap: 6 },
  replies: { borderLeftWidth: 2, borderColor: "#70818b", paddingLeft: 10 },
  heading: { color: "#35454f", fontSize: 13, fontWeight: "600" },
  reply: { marginTop: 4, color: "#101820", fontSize: 15 },
  options: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#aab6bd",
    paddingHorizontal: 14,
    backgroundColor: "#f1f4f6",
  },
  option: {
    color: "#101820",
    fontSize: 16,
    lineHeight: 22,
    paddingVertical: 9,
  },
});
