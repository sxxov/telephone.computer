import type { SendRecord } from "@common/contracts/native/send";
import type { SourceNetwork } from "@common/contracts/source";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { attachmentLabel } from "../attachment";
import { sendRecordText } from "../send-state";

type SendListProps = {
  /** Oldest first, below the timeline's newest message. */
  records: readonly SendRecord[];
  network: SourceNetwork;
  hasOlder: boolean;
  onLoadOlder: () => void;
};

/** Sends the source has not echoed into the chat yet, with their state. */
export function SendList(props: r<SendListProps>) {
  if (props.records.length === 0 && !props.hasOlder) return null;
  return (
    <View>
      {props.hasOlder && (
        <Pressable
          accessibilityRole="button"
          onPress={props.onLoadOlder}
          style={styles.older}
        >
          <Text style={styles.link}>Older sent messages</Text>
        </Pressable>
      )}
      {props.records.map((record: r<SendRecord>) => (
        <View key={record.commandId} style={styles.row}>
          <View style={styles.bubble}>
            {record.attachment !== undefined && (
              <Text style={styles.attachment}>
                {attachmentLabel(record.attachment)}
              </Text>
            )}
            {record.text !== "" && (
              <Text style={styles.text}>{record.text}</Text>
            )}
            <Text style={styles.meta}>
              {sendRecordText(record, props.network)}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  older: { alignSelf: "center", padding: 10 },
  link: { color: "#204d75", fontSize: 15, fontWeight: "600" },
  row: { paddingHorizontal: 12, paddingVertical: 4, alignItems: "flex-end" },
  bubble: {
    maxWidth: "85%",
    padding: 10,
    borderRadius: 14,
    backgroundColor: "#dcebf7",
  },
  text: { color: "#101820", fontSize: 16 },
  attachment: { color: "#204d75", fontSize: 14, fontWeight: "600" },
  meta: { marginTop: 4, color: "#35454f", fontSize: 12 },
});
