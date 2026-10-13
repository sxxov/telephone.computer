import type { TimelineEvent } from "@common/contracts/native/read-model";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ComposerModel } from "../../composer/hooks/useComposer";
import type { Replies } from "../replies";
import { ReplySlot } from "./ReplySlot";

type ActionsProps = {
  event: TimelineEvent;
  composer: ComposerModel;
  replies: Replies;
  replyable: boolean;
};

/** A message's Reply action and, for a replyable target, its reply slot. */
export function MessageActions(props: r<ActionsProps>) {
  const { event, composer } = props;
  return (
    <View>
      {composer.sends && !event.removed && (
        <Pressable
          accessibilityRole="button"
          onPress={() => composer.selectReply(event)}
          style={styles.action}
        >
          <Text style={styles.link}>Reply</Text>
        </Pressable>
      )}
      {props.replyable && (
        <ReplySlot
          replies={props.replies.repliesTo.get(event.sequence) ?? []}
          options={[]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  action: {
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  link: { color: "#204d75", fontSize: 14, fontWeight: "600" },
});
