import type { TimelineEvent } from "@common/contracts/native/read-model";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import type { DraftStore } from "../../../data/drafts";
import { messageText, networkLabel } from "../../chats/format";
import { useSends } from "../../composer/api";
import { Composer } from "../../composer/components/Composer";
import { SendList } from "../../composer/components/SendList";
import {
  useComposer,
  type ComposerModel,
} from "../../composer/hooks/useComposer";
import { unshownSends } from "../../composer/send-state";
import { MediaReadsOpen, useScrollIdle } from "../../media/api";
import { TimelineMedia } from "../../media/components/LoadedMedia";
import type { SuggestionScope } from "../../suggestions/api";
import { RefineBar } from "../../suggestions/components/RefineBar";
import { TargetSuggestions } from "../../suggestions/components/TargetSuggestions";
import type { SuggestionTarget } from "../../suggestions/requests";
import { bottomAnchor } from "../anchor";
import { useReplyableTargets, useTimeline } from "../api";
import type { Replies } from "../replies";
import type { ReplyableTarget } from "../replyable";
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

type SlotProps = {
  event: TimelineEvent;
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
  composer: ComposerModel;
  onRefine: (target: r<SuggestionTarget>) => void;
};

/** A replyable message's suggestion slot in a paid group; null otherwise. */
function slotFor(props: r<SlotProps>) {
  const listed = props.replyable.get(props.event.messageId);
  if (listed === undefined || props.scope === null) return null;
  const target = {
    targetKey: listed.targetKey,
    messageId: props.event.messageId,
    sentAt: listed.sentAt,
    sequence: props.event.sequence,
  };
  return (
    <TargetSuggestions
      scope={props.scope}
      target={target}
      onPick={props.composer.setText}
      onRefine={() => props.onRefine(target)}
    />
  );
}

/** Each message's actions: reply, and in a paid group its suggestion slot. */
function actionsFor(props: r<Omit<SlotProps, "event"> & { replies: Replies }>) {
  return (event: r<TimelineEvent>) => (
    <MessageActions
      event={event}
      composer={props.composer}
      replies={props.replies}
      suggestions={slotFor({ ...props, event })}
    />
  );
}

/** The paid group view's suggestion scope for this chat; null outside one. */
function useSuggestionScope(
  props: r<ConversationProps>,
): SuggestionScope | null {
  const { account, chat, chatKey, groupId } = props;
  return useMemo(
    () =>
      groupId === null
        ? null
        : { groupId, chatKey, connection: account.connection, chat },
    [groupId, chatKey, account.connection, chat],
  );
}

/** One chat's timeline, unsent sends and composer. */
export function Conversation(props: r<ConversationProps>) {
  const { account, chat, chatKey, groupId } = props;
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
  const replyable = useReplyableTargets(groupId, chatKey, timeline.events);
  const scope = useSuggestionScope(props);
  const [wand, setWand] = useState<r<SuggestionTarget> | null>(null);
  const [anchor] = useState(bottomAnchor);
  // Photos read only while the timeline is still.
  const scroll = useScrollIdle();
  return (
    <View style={styles.root}>
      <Text style={styles.detail}>
        {networkLabel(chat.network)} · {account.accountId}
      </Text>
      <MediaReadsOpen.Provider value={scroll.idle}>
        <View style={styles.timeline}>
          <Timeline
            events={timeline.events}
            replies={timeline.replies}
            senders={timeline.senders}
            ownId={account.accountId}
            now={Date.now()}
            loading={timeline.loading}
            failed={timeline.failed}
            hasOlder={timeline.hasOlder}
            loadingOlder={timeline.loadingOlder}
            onLoadOlder={timeline.loadOlder}
            onRetry={timeline.retry}
            onVisible={timeline.onVisible}
            anchor={anchor}
            scroll={scroll.handlers}
            media={(event: r<TimelineEvent>) => (
              <TimelineMedia connection={account.connection} event={event} />
            )}
            actions={actionsFor({
              replies: timeline.replies,
              replyable,
              scope,
              composer,
              onRefine: setWand,
            })}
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
      </MediaReadsOpen.Provider>
      <RefineBar
        drafts={props.drafts}
        connection={account.connection}
        chat={chat}
        chatKey={chatKey}
        target={wand}
        onClose={() => setWand(null)}
      />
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
