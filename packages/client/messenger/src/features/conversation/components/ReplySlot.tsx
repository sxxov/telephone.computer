import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { messageText } from "../../chats/format";

type ReplySlotProps = {
  /** The target's actual replies, by explicit reply links, oldest first. */
  replies: readonly TimelineEvent[];
  /** The target's suggestion slot, which keeps its own size in every state. */
  suggestions: ReactNode;
};

/**
 * Below a replyable message: its actual replies first (C24), then its
 * suggestion slot, so late or fewer options never move the chat.
 */
export function ReplySlot(props: r<ReplySlotProps>) {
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
      {props.suggestions}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { marginTop: 6, gap: 6 },
  replies: { borderLeftWidth: 2, borderColor: "#70818b", paddingLeft: 10 },
  heading: { color: "#35454f", fontSize: 13, fontWeight: "600" },
  reply: { marginTop: 4, color: "#101820", fontSize: 15 },
});
