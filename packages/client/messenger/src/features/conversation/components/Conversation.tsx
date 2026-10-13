import type { TimelineEvent } from "@common/contracts/native/read-model";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import type { DraftStore } from "../../../data/drafts";
import { messageText, networkLabel } from "../../chats/format";
import { useSends } from "../../composer/api";
import { Composer } from "../../composer/components/Composer";
import { SendList } from "../../composer/components/SendList";
import { useComposer } from "../../composer/hooks/useComposer";
import { unshownSends } from "../../composer/send-state";
import { useReplyableTargets, useTimeline } from "../api";
import { MessageActions } from "./MessageActions";
import { Timeline } from "./Timeline";

type ConversationProps = {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  /** The read model's key for this chat. */
  chatKey: string;
  drafts: DraftStore;
  /** The group view the chat is open in; null in All Chats or a filter. */
  groupId: string | null;
};

/** The quoted message's text when it is loaded. */
function replyLabel(
  replyTo: r<SourceMessageRef> | null,
  events: readonly r<TimelineEvent>[],
): string | null {
  if (replyTo === null) return null;
  const quoted = events.find(
    (event: r<TimelineEvent>) =>
      event.messageId === replyTo.messageId &&
      (replyTo.partId === undefined || event.partId === replyTo.partId),
  );
  return quoted === undefined ? null : messageText(quoted);
}

/** One chat's timeline, unsent sends and composer. */
export function Conversation(props: r<ConversationProps>) {
  const { account, chat, chatKey } = props;
  const timeline = useTimeline(account.connection, chatKey);
  const composer = useComposer({
    drafts: props.drafts,
    connection: account.connection,
    chat,
    groupId: props.groupId,
  });
  const sends = useSends(account.connection, chatKey, chat);
  const records = useMemo(
    () => unshownSends(sends.data?.pages ?? []),
    [sends.data],
  );
  const replyable = useReplyableTargets(
    props.groupId,
    chatKey,
    timeline.events,
  );
  return (
    <View style={styles.root}>
      <Text style={styles.detail}>
        {networkLabel(chat.network)} · {account.accountId}
      </Text>
      <View style={styles.timeline}>
        <Timeline
          events={timeline.events}
          replies={timeline.replies}
          ownId={account.accountId}
          now={Date.now()}
          loading={timeline.loading}
          failed={timeline.failed}
          hasOlder={timeline.hasOlder}
          loadingOlder={timeline.loadingOlder}
          onLoadOlder={timeline.loadOlder}
          onRetry={timeline.retry}
          onVisible={timeline.onVisible}
          actions={(event: r<TimelineEvent>) => (
            <MessageActions
              event={event}
              composer={composer}
              replies={timeline.replies}
              replyable={replyable.has(event.messageId)}
            />
          )}
          footer={
            <SendList
              records={records}
              network={chat.network}
              hasOlder={sends.hasNextPage}
              onLoadOlder={() => void sends.fetchNextPage()}
            />
          }
        />
      </View>
      <Composer
        model={composer}
        replyLabel={replyLabel(composer.replyTo, timeline.events)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  detail: { paddingHorizontal: 20, paddingTop: 8, color: "#35454f" },
  timeline: { flex: 1, marginTop: 8 },
});
