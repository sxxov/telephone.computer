import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { messageText, timeLabel } from "../../chats/format";
import { labelMain, type PersonLabel } from "../senders";

export type MessageRowProps = {
  event: TimelineEvent;
  /** The loaded message this one replies to; undefined when not loaded. */
  quote: TimelineEvent | undefined;
  /** Who sent it, as the timeline names them (C122). */
  sender: PersonLabel;
  mine: boolean;
  now: number;
  /** The message's attachment, shown above its text. */
  media: ReactNode;
  actions: ReactNode;
};

function quoteText(quote: r<TimelineEvent> | undefined): string {
  return quote === undefined
    ? "Reply to an earlier message"
    : `Reply to: ${messageText(quote)}`;
}

/** One message with its explicit reply link, time and edit marker. */
export function MessageRow(props: r<MessageRowProps>) {
  const { event } = props;
  return (
    <View style={[styles.row, props.mine ? styles.mine : styles.theirs]}>
      <View style={[styles.bubble, props.mine && styles.bubbleMine]}>
        {!props.mine && (
          <Text numberOfLines={1} style={styles.sender}>
            {labelMain(props.sender)}
            {props.sender.note !== null && (
              <Text style={styles.note}> {props.sender.note}</Text>
            )}
          </Text>
        )}
        {event.replyTo !== null && (
          <Text numberOfLines={2} style={styles.quote}>
            {quoteText(props.quote)}
          </Text>
        )}
        {props.media}
        {/* An attachment's view names it; a caption shows below it. */}
        {(event.text !== "" || event.removed || props.media === null) && (
          <Text style={event.removed ? styles.removed : styles.text}>
            {messageText(event)}
          </Text>
        )}
        <Text style={styles.meta}>
          {timeLabel(event.sentAt, props.now)}
          {event.edited ? " · edited" : ""}
        </Text>
      </View>
      {props.actions}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 12, paddingVertical: 4 },
  mine: { alignItems: "flex-end" },
  theirs: { alignItems: "flex-start" },
  bubble: {
    maxWidth: "85%",
    padding: 10,
    borderRadius: 14,
    backgroundColor: "#f1f4f6",
  },
  bubbleMine: { backgroundColor: "#dcebf7" },
  sender: { color: "#35454f", fontSize: 13, fontWeight: "600" },
  note: { color: "#5b6b75", fontWeight: "400" },
  quote: {
    marginBottom: 4,
    paddingLeft: 8,
    borderLeftWidth: 2,
    borderColor: "#70818b",
    color: "#35454f",
    fontSize: 14,
  },
  text: { color: "#101820", fontSize: 16 },
  removed: { color: "#35454f", fontSize: 16, fontStyle: "italic" },
  meta: { marginTop: 4, color: "#35454f", fontSize: 12 },
});
