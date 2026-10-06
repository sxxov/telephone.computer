import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

interface ComposerProps {
  text: string;
  onChangeText(text: string): void;
  onSend: ((text: string) => void) | null;
  disabled?: boolean;
  replyLabel?: string;
  onCancelReply?: () => void;
}

export function Composer(props: r<ComposerProps>) {
  const sendDisabled =
    props.onSend === null ||
    props.disabled === true ||
    props.text.trim() === "";
  return (
    <View>
      {props.replyLabel !== undefined && (
        <View style={styles.reply}>
          <Text>Replying to {props.replyLabel}</Text>
          <Pressable accessibilityRole="button" onPress={props.onCancelReply}>
            <Text>Cancel reply</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel="Message"
          multiline
          onChangeText={props.onChangeText}
          placeholder="Write a message"
          style={styles.input}
          value={props.text}
        />
        <Pressable
          accessibilityRole="button"
          disabled={sendDisabled}
          onPress={() => {
            if (!sendDisabled && props.onSend !== null)
              props.onSend(props.text);
          }}
          style={[styles.send, sendDisabled && styles.sendDisabled]}
        >
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  reply: { padding: 12, gap: 8, backgroundColor: "#e8eff3" },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#aab6bd",
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 140,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 12,
    fontSize: 16,
    color: "#101820",
  },
  send: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#101820",
  },
  sendDisabled: { opacity: 0.45 },
  sendText: { color: "#ffffff", fontSize: 15, fontWeight: "600" },
});
