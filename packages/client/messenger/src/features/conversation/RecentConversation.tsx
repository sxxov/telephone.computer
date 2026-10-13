import type { TimelineEvent } from "@common/contracts/native/read-model";
import {
  sourcePartKey,
  type CanonicalChatRef,
  type SourceMessageRef,
} from "@common/contracts/source";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { LinkedLocalAccount } from "../../connectors/runtime";
import { readCommonSuggestion, type CookieClient } from "../../data/control";
import type { DraftStore } from "../../data/drafts";
import {
  CommonSuggestionView,
  type CommonSuggestionViewInput,
  type CommonSuggestionSnapshot,
} from "../../data/common-suggestion-view";
import { networkLabel } from "../chats/format";
import { useSends } from "../composer/api";
import { Composer } from "../composer/components/Composer";
import { SendList } from "../composer/components/SendList";
import { useComposer } from "../composer/hooks/useComposer";
import { unshownSends } from "../composer/send-state";
import { SuggestionSlot } from "./SuggestionSlot";
import { useTimeline } from "./api";
import { Timeline } from "./components/Timeline";

interface RecentConversationProps {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  /** The read model's key for this chat. */
  chatKey: string;
  title: string;
  drafts: wr<DraftStore>;
  activeGroupId: string | null;
  suggestionClosing(): Promise<void> | null;
  onSuggestionClosing(task: r<Promise<void>>): void;
  suggestion?: {
    client: CookieClient;
    origin: string;
    actorId: string;
    sessionId: string;
    groupId: string;
    accessRevision: number;
    ownerConnectionId: string;
    ruleRevision: number;
    assignmentId: string;
    assignmentEpoch: number;
    uploadSeed: { id: string; source: SourceMessageRef } | null;
  };
  onClose?(): void;
  preparation?: {
    busy: boolean;
    status: string;
    next: boolean;
    canPrepare: boolean;
    upload: boolean;
    uploadLabel: "Upload prepared subset" | "Continue saved upload";
    onPrepare(): void;
    onUpload(): void;
    onCancel(): void;
  };
  terminalRecovery?: { busy: boolean; status: string; onRecover(): void };
}

function eventSource(
  chat: r<CanonicalChatRef>,
  event: r<TimelineEvent>,
): SourceMessageRef {
  return {
    chat,
    messageId: event.messageId,
    ...(event.partId === "" ? {} : { partId: event.partId }),
  };
}

export function RecentConversation(props: r<RecentConversationProps>) {
  const timeline = useTimeline(props.account.connection, props.chatKey);
  const composer = useComposer({
    drafts: props.drafts,
    connection: props.account.connection,
    chat: props.chat,
    groupId: props.activeGroupId,
  });
  const sendPages = useSends(
    props.account.connection,
    props.chatKey,
    props.chat,
  );
  const sends = useMemo(
    () => unshownSends(sendPages.data?.pages ?? []),
    [sendPages.data],
  );
  const [, setPublishedSuggestion] =
    useState<r<CommonSuggestionSnapshot> | null>(null);
  const suggestionOwner = useRef<CommonSuggestionView | null>(null);
  const proposed = props.suggestion;
  const suggestionScoped =
    proposed !== undefined && props.activeGroupId === proposed.groupId;
  // Only a paid group's conversation offers suggestion targets.
  const visible = useMemo(
    () =>
      suggestionScoped
        ? timeline.events.flatMap((event: r<TimelineEvent>) =>
            event.edited || event.removed
              ? []
              : [
                  {
                    source: eventSource(props.chat, event),
                    sequence: event.sequence,
                    text: event.text,
                  },
                ],
          )
        : [],
    [suggestionScoped, timeline.events, props.chat],
  );
  const visibleSequences = useMemo(
    () =>
      new Set(
        visible.map(
          (target: r<CommonSuggestionViewInput["visible"][number]>) =>
            target.sequence,
        ),
      ),
    [visible],
  );
  const suggestionInput: CommonSuggestionViewInput = {
    scope:
      proposed === undefined || !suggestionScoped
        ? null
        : {
            client: proposed.client,
            origin: proposed.origin,
            actorId: proposed.actorId,
            sessionId: proposed.sessionId,
            groupId: proposed.groupId,
            accessRevision: proposed.accessRevision,
            ruleRevision: proposed.ruleRevision,
            assignmentId: proposed.assignmentId,
            assignmentEpoch: proposed.assignmentEpoch,
            ownerConnectionId: proposed.ownerConnectionId,
            connectionId: props.account.connection.connectionId,
            generation: props.account.connection.generation,
            chat: props.chat,
          },
    visible,
    uploadSeed: proposed?.uploadSeed ?? null,
  };
  const suggestionRenderInput =
    useRef<r<CommonSuggestionViewInput>>(suggestionInput);
  suggestionRenderInput.current = suggestionInput;
  const suggestionCommittedInput =
    useRef<r<CommonSuggestionViewInput>>(suggestionInput);
  useLayoutEffect(() => {
    suggestionCommittedInput.current = suggestionInput;
    suggestionOwner.current?.update(suggestionInput);
  });
  useLayoutEffect(() => {
    let attached = true;
    const start = (): void => {
      if (!attached) return;
      const next = new CommonSuggestionView(
        props.drafts,
        readCommonSuggestion,
        (snapshot: r<CommonSuggestionSnapshot> | null) => {
          if (!attached || suggestionOwner.current !== next) return;
          setPublishedSuggestion(
            snapshot === null
              ? null
              : next.snapshot(suggestionRenderInput.current),
          );
        },
      );
      suggestionOwner.current = next;
      next.update(suggestionCommittedInput.current);
      setPublishedSuggestion(next.snapshot(suggestionRenderInput.current));
    };
    const closing = props.suggestionClosing();
    if (closing === null) start();
    else void closing.then(start);
    return () => {
      attached = false;
      const previous = suggestionOwner.current;
      suggestionOwner.current = null;
      if (previous !== null) props.onSuggestionClosing(previous.close());
    };
  }, [props.drafts, props.suggestionClosing, props.onSuggestionClosing]);
  const suggestion = suggestionOwner.current?.snapshot(suggestionInput) ?? null;

  function messageActions(event: r<TimelineEvent>) {
    const source = eventSource(props.chat, event);
    const target =
      suggestion !== null &&
      sourcePartKey(source) === sourcePartKey(suggestion.target.source);
    const replies = timeline.replies.repliesTo.get(event.sequence) ?? [];
    return (
      <View>
        {composer.sends && !event.removed && (
          <Pressable
            accessibilityRole="button"
            onPress={() => composer.selectReply(event)}
            style={styles.back}
          >
            <Text>Reply</Text>
          </Pressable>
        )}
        {suggestionInput.scope !== null &&
          visibleSequences.has(event.sequence) && (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                suggestionOwner.current?.show(
                  suggestionRenderInput.current,
                  source,
                )
              }
              style={styles.action}
            >
              <Text style={styles.actionText}>Show common suggestion</Text>
            </Pressable>
          )}
        {target && suggestion !== null && (
          <View>
            {replies.length > 0 && (
              <View style={styles.replyList}>
                <Text style={styles.replyHeading}>Replies</Text>
                {replies.map((reply: r<TimelineEvent>) => (
                  <Text key={reply.sequence} style={styles.reply}>
                    {reply.text}
                  </Text>
                ))}
              </View>
            )}
            <SuggestionSlot
              state={suggestion.state}
              stale={suggestion.stale}
              onAccept={() =>
                suggestionOwner.current?.use(
                  suggestionRenderInput.current,
                  suggestion.token,
                )
              }
            />
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                suggestionOwner.current?.refresh(suggestionRenderInput.current)
              }
              style={styles.action}
            >
              <Text style={styles.actionText}>Refresh suggestion</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  const sendList = (
    <SendList
      records={sends}
      network={props.chat.network}
      hasOlder={sendPages.hasNextPage}
      onLoadOlder={() => void sendPages.fetchNextPage()}
    />
  );

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
        {props.title}
      </Text>
      <Text style={styles.detail}>
        {networkLabel(props.chat.network)} · {props.account.accountId}
      </Text>
      {props.preparation !== undefined && (
        <View>
          <Pressable
            accessibilityRole="button"
            disabled={props.preparation.busy || !props.preparation.canPrepare}
            onPress={props.preparation.onPrepare}
            style={styles.action}
          >
            <Text style={styles.actionText}>
              {props.preparation.busy
                ? "Working…"
                : props.preparation.next
                  ? "Prepare next local window"
                  : "Prepare chat for AI"}
            </Text>
          </Pressable>
          {props.preparation.upload && (
            <Pressable
              accessibilityRole="button"
              disabled={props.preparation.busy}
              onPress={props.preparation.onUpload}
              style={styles.action}
            >
              <Text style={styles.actionText}>
                {props.preparation.uploadLabel}
              </Text>
            </Pressable>
          )}
          {props.preparation.busy && (
            <Pressable
              accessibilityRole="button"
              onPress={props.preparation.onCancel}
              style={styles.back}
            >
              <Text>Cancel action</Text>
            </Pressable>
          )}
          {props.preparation.status !== "" && (
            <Text accessibilityLiveRegion="polite" style={styles.detail}>
              {props.preparation.status}
            </Text>
          )}
        </View>
      )}
      {props.terminalRecovery !== undefined && (
        <View>
          <Pressable
            accessibilityRole="button"
            disabled={props.terminalRecovery.busy}
            onPress={props.terminalRecovery.onRecover}
            style={styles.action}
          >
            <Text style={styles.actionText}>
              Check saved completion receipts
            </Text>
          </Pressable>
          {props.preparation === undefined &&
            props.terminalRecovery.status !== "" && (
              <Text accessibilityLiveRegion="polite" style={styles.detail}>
                {props.terminalRecovery.status}
              </Text>
            )}
        </View>
      )}
      <View style={styles.timeline}>
        <Timeline
          events={timeline.events}
          replies={timeline.replies}
          ownId={props.account.accountId}
          now={Date.now()}
          loading={timeline.loading}
          failed={timeline.failed}
          hasOlder={timeline.hasOlder}
          loadingOlder={timeline.loadingOlder}
          onLoadOlder={timeline.loadOlder}
          onRetry={timeline.retry}
          onVisible={timeline.onVisible}
          actions={messageActions}
          footer={sendList}
        />
      </View>
      <Composer model={composer} replyLabel={null} />
      {props.onClose !== undefined && (
        <Pressable
          accessibilityRole="button"
          onPress={props.onClose}
          style={styles.back}
        >
          <Text>Back to chats</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { flex: 1, width: "100%", paddingTop: 12 },
  title: {
    paddingHorizontal: 20,
    fontSize: 20,
    fontWeight: "600",
    color: "#101820",
  },
  timeline: { flex: 1, marginTop: 8 },
  detail: { marginTop: 4, paddingHorizontal: 20, color: "#35454f" },
  replyList: {
    marginTop: 6,
    borderLeftWidth: 2,
    borderColor: "#70818b",
    paddingLeft: 10,
  },
  replyHeading: { color: "#35454f", fontWeight: "600" },
  reply: { marginTop: 4 },
  action: {
    marginTop: 8,
    marginHorizontal: 12,
    padding: 12,
    backgroundColor: "#101820",
  },
  actionText: { color: "#ffffff", fontSize: 16 },
  back: { marginTop: 6, paddingHorizontal: 12, paddingVertical: 8 },
});
