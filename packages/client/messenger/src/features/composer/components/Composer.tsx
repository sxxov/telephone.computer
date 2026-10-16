import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { draftAttachmentLabel, type AttachChoice } from "../attachment";
import type { ComposerModel } from "../hooks/useComposer";
import { sendStateText } from "../send-state";

type ComposerProps = {
  model: ComposerModel;
  /** The quoted message, as the timeline shows it; null when not loaded. */
  replyLabel: string | null;
};

/** The reply being written, if any, and how to drop it. */
function ReplyChip(props: r<ComposerProps>) {
  if (props.model.replyTo === null) return null;
  return (
    <View style={styles.reply}>
      <Text numberOfLines={1} style={styles.replyText}>
        Replying to {props.replyLabel ?? "an earlier message"}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={props.model.cancelReply}
        style={styles.inline}
      >
        <Text style={styles.link}>Cancel reply</Text>
      </Pressable>
    </View>
  );
}

const ATTACH_CHOICES: readonly { choice: AttachChoice; label: string }[] = [
  { choice: "photo", label: "Photo" },
  { choice: "file", label: "File" },
  { choice: "location", label: "Location" },
];

/** What is attached, if anything, and how to attach or drop it. */
function AttachBar(props: r<{ model: ComposerModel }>) {
  const { model } = props;
  if (!model.sends) return null;
  return (
    <View style={styles.attach}>
      {model.attachment === null ? (
        ATTACH_CHOICES.map(({ choice, label }) => (
          <Pressable
            accessibilityLabel={`Attach ${label.toLowerCase()}`}
            accessibilityRole="button"
            key={choice}
            onPress={() => model.attach(choice)}
            style={styles.inline}
          >
            <Text style={styles.link}>{label}</Text>
          </Pressable>
        ))
      ) : (
        <>
          <Text numberOfLines={1} style={styles.replyText}>
            {draftAttachmentLabel(model.attachment)}
          </Text>
          <Pressable
            accessibilityLabel="Remove attachment"
            accessibilityRole="button"
            onPress={model.removeAttachment}
            style={styles.inline}
          >
            <Text style={styles.link}>Remove</Text>
          </Pressable>
        </>
      )}
      {model.attachProblem !== null && (
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          {model.attachProblem}
        </Text>
      )}
    </View>
  );
}

/** The latest send's state (U05); a waiting send can be tried again now. */
function SendLine(props: r<{ model: ComposerModel }>) {
  const { model } = props;
  const text = model.replyProblem ?? sendStateText(model.state, model.network);
  if (text === null) return null;
  return (
    <View style={styles.line}>
      <Text accessibilityLiveRegion="polite" style={styles.status}>
        {text}
      </Text>
      {model.state.kind === "queued" && (
        <Pressable
          accessibilityRole="button"
          onPress={model.retry}
          style={styles.inline}
        >
          <Text style={styles.link}>Try now</Text>
        </Pressable>
      )}
    </View>
  );
}

/** The message field and its explicit Send button. */
export function Composer(props: r<ComposerProps>) {
  const { model } = props;
  return (
    <View>
      <ReplyChip {...props} />
      <AttachBar model={model} />
      <SendLine model={model} />
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel="Message"
          multiline
          onChangeText={model.setText}
          placeholder={
            model.sends ? "Write a message" : "Sending is not available here"
          }
          style={styles.input}
          value={model.text}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !model.canSend }}
          disabled={!model.canSend}
          onPress={model.send}
          style={[styles.send, !model.canSend && styles.sendDisabled]}
        >
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  reply: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: "#e8eff3",
  },
  replyText: { flex: 1, color: "#101820", fontSize: 14 },
  attach: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  status: { flex: 1, color: "#35454f", fontSize: 14 },
  inline: { paddingVertical: 6 },
  link: { color: "#204d75", fontSize: 14, fontWeight: "600" },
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
