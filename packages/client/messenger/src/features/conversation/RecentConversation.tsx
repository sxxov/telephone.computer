import type {
  LocalSendPage,
  LocalSendCursor,
  LocalSendRecord,
} from "@common/contracts/connector";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import {
  canonicalChatKey,
  sourcePartKey,
  type CanonicalChatRef,
  type SourceMessageRef,
} from "@common/contracts/source";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  type AppStateStatus,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Crypto from "expo-crypto";

import {
  readConnectorSendStatus,
  readConnectorSendStatuses,
  readConnectorReplyTarget,
  sendConnectorMessage,
  subscribeConnectorChanges,
  type LinkedLocalAccount,
} from "../../connectors/runtime";
import { readCommonSuggestion, type CookieClient } from "../../data/control";
import { DraftStore, type ComposerDraft } from "../../data/drafts";
import {
  CommonSuggestionView,
  type CommonSuggestionViewInput,
  type CommonSuggestionSnapshot,
} from "../../data/common-suggestion-view";
import { networkLabel } from "../chats/format";
import { SuggestionSlot } from "./SuggestionSlot";
import { Composer } from "../composer/Composer";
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

function partKey(messageId: string, partId: string | undefined): string {
  return `${messageId}\u0000${partId ?? ""}`;
}

/** Saved sends, less the confirmed ones the timeline already shows. */
function unshownSends(
  records: readonly r<LocalSendRecord>[],
  events: readonly r<TimelineEvent>[],
): readonly r<LocalSendRecord>[] {
  const confirmed = new Set(
    records.flatMap((record: r<LocalSendRecord>) =>
      record.display.kind === "canonical"
        ? [record.display.event.source.messageId]
        : [],
    ),
  );
  const shown = new Set<string>();
  if (confirmed.size > 0)
    for (const event of events)
      if (confirmed.has(event.messageId))
        shown.add(partKey(event.messageId, event.partId));
  return records.filter(
    (record: r<LocalSendRecord>) =>
      record.display.kind !== "canonical" ||
      !shown.has(
        partKey(
          record.display.event.source.messageId,
          record.display.event.source.partId,
        ),
      ),
  );
}

function sendLabel(record: r<LocalSendRecord>): string {
  if (record.status === "source_confirmed") return "Accepted by WhatsApp";
  if (record.status === "outcome_unknown")
    return "Send outcome unknown · not resent";
  if (record.status === "retryable_failure" && !record.dispatchStarted)
    return "Not sent · edit or send explicitly";
  return record.status === "queued" ? "Send pending" : "Send failed";
}

export function RecentConversation(props: r<RecentConversationProps>) {
  const timeline = useTimeline(props.account.connection, props.chatKey);
  const sendCursor = useRef<LocalSendCursor | null>(null);
  const sendRead = useRef(0);
  const [error, setError] = useState("");
  const [sendPage, setSendPage] = useState<LocalSendPage | null>(null);
  const [sendBusy, setSendBusy] = useState(false);
  const [draft, setDraft] = useState<ComposerDraft>(() =>
    props.drafts.read(props.account.connection.connectionId, props.chat),
  );
  const [, setPublishedSuggestion] =
    useState<r<CommonSuggestionSnapshot> | null>(null);
  const suggestionOwner = useRef<CommonSuggestionView | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    sendCursor.current = null;
    setError("");
    return () => {
      if (generation.current === currentGeneration) generation.current++;
    };
  }, [props.account, props.chat]);

  const chatKey = canonicalChatKey(props.chat);
  const scopedSends =
    sendPage?.connectionId === props.account.connection.connectionId &&
    sendPage.generation === props.account.connection.generation &&
    canonicalChatKey(sendPage.chat) === chatKey
      ? sendPage
      : null;
  const sends = useMemo(
    () => unshownSends(scopedSends?.items ?? [], timeline.events),
    [scopedSends, timeline.events],
  );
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

  useLayoutEffect(() => {
    setDraft(
      props.drafts.selectGroup(
        props.account.connection.connectionId,
        props.chat,
        props.activeGroupId,
      ),
    );
  }, [
    props.drafts,
    props.account.connection.connectionId,
    props.chat,
    props.activeGroupId,
  ]);

  // Saved send statuses are not in the read model; they are read again when
  // the connector reports a change and when the app returns to the foreground.
  useEffect(() => {
    let active = AppState.currentState === "active";
    const changed = (): void => {
      if (active) void refreshSends(sendCursor.current);
    };
    const subscription = subscribeConnectorChanges(
      props.account.connection,
      changed,
    );
    const foreground = AppState.addEventListener(
      "change",
      (state: r<AppStateStatus>) => {
        active = state === "active";
        changed();
      },
    );
    void refreshSends(null);
    return () => {
      subscription.remove();
      foreground.remove();
    };
  }, [props.account, props.chat]);

  async function refreshSends(
    cursor: r<LocalSendCursor> | null,
  ): Promise<void> {
    if (props.account.connection.network !== "whatsapp") return;
    sendCursor.current = cursor;
    const run = ++sendRead.current;
    const currentGeneration = generation.current;
    const account = props.account;
    const chat = props.chat;
    const drafts = props.drafts;
    try {
      const result = await readConnectorSendStatuses(
        account.connection,
        chat,
        cursor,
        16,
      );
      const submitted = drafts.readSubmission(
        account.connection.connectionId,
        chat,
      );
      if (submitted !== null) {
        const status = await readConnectorSendStatus(
          account.connection,
          chat,
          submitted.ticket.command.commandId,
        );
        drafts.recoverSend(submitted.ticket, status, account.connection);
      }
      if (generation.current !== currentGeneration || sendRead.current !== run)
        return;
      setSendPage(result);
      setSendBusy(false);
      setDraft(drafts.read(account.connection.connectionId, chat));
    } catch {
      if (generation.current === currentGeneration)
        setError("Could not read saved send status. No message was resent.");
    }
  }

  async function selectReply(source: r<SourceMessageRef>): Promise<void> {
    const currentGeneration = generation.current;
    try {
      const target = await readConnectorReplyTarget(
        props.account.connection,
        source,
      );
      if (generation.current !== currentGeneration) return;
      if (target.kind !== "observed" || !target.canReply) {
        setError("This message is no longer available for replies");
        return;
      }
      setDraft(
        props.drafts.setReply(
          props.account.connection.connectionId,
          props.chat,
          target.event.source,
        ),
      );
      setError("");
    } catch {
      if (generation.current === currentGeneration)
        setError("Could not select this reply target");
    }
  }

  async function sendMessage(): Promise<void> {
    const account = props.account;
    const chat = props.chat;
    const drafts = props.drafts;
    const currentGeneration = generation.current;
    const ticket = drafts.beginSend(
      account.connection.connectionId,
      account.connection,
      chat,
      Crypto.randomUUID(),
    );
    if (ticket === null) return;
    setSendBusy(true);
    setError("");
    try {
      const status = await sendConnectorMessage(
        account.connection,
        ticket.command,
      );
      drafts.finishSend(ticket, status);
    } catch {
      drafts.finishSend(ticket, null);
      try {
        const status = await readConnectorSendStatus(
          account.connection,
          chat,
          ticket.command.commandId,
        );
        drafts.recoverSend(ticket, status, account.connection);
      } catch {
        if (generation.current === currentGeneration)
          setError(
            "Send status is unresolved. Check saved status before sending again.",
          );
      }
    } finally {
      if (generation.current === currentGeneration) {
        setSendBusy(false);
        setDraft(drafts.read(account.connection.connectionId, chat));
        void refreshSends(null);
      }
    }
  }

  function messageActions(event: r<TimelineEvent>) {
    const source = eventSource(props.chat, event);
    const target =
      suggestion !== null &&
      sourcePartKey(source) === sourcePartKey(suggestion.target.source);
    const replies = timeline.replies.repliesTo.get(event.sequence) ?? [];
    return (
      <View>
        {props.account.connection.network === "whatsapp" && !event.removed && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void selectReply(source)}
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
              onAccept={() => {
                const applied = suggestionOwner.current?.use(
                  suggestionRenderInput.current,
                  suggestion.token,
                );
                if (applied != null) setDraft(applied);
              }}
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
    <View>
      {sends.map((record: r<LocalSendRecord>) => (
        <View key={record.commandId} style={styles.message}>
          <Text style={styles.detail}>{sendLabel(record)}</Text>
          {record.display.kind === "removed" ? (
            <Text>Message removed</Text>
          ) : record.display.kind === "provisional" ? (
            <View>
              <Text>{record.display.text}</Text>
              <Text style={styles.detail}>
                Submitted locally · {record.submittedAt}
              </Text>
            </View>
          ) : (
            <Text>{record.display.event.text}</Text>
          )}
        </View>
      ))}
      {scopedSends?.nextCursor != null && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void refreshSends(scopedSends.nextCursor)}
          style={styles.back}
        >
          <Text>Older sent messages</Text>
        </Pressable>
      )}
    </View>
  );

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
        {props.title}
      </Text>
      <Text style={styles.detail}>
        {networkLabel(props.chat.network)} · {props.account.accountId}
      </Text>
      {error !== "" && <Text style={styles.error}>{error}</Text>}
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
      <Composer
        text={draft.text}
        {...(draft.replyTo === undefined
          ? {}
          : { replyLabel: "selected message" })}
        onCancelReply={() =>
          setDraft(
            props.drafts.setReply(
              props.account.connection.connectionId,
              props.chat,
              null,
            ),
          )
        }
        onChangeText={(text: string) =>
          setDraft(
            props.drafts.setText(
              props.account.connection.connectionId,
              props.chat,
              text,
            ),
          )
        }
        onSend={
          props.account.connection.network === "whatsapp"
            ? () => void sendMessage()
            : null
        }
        disabled={
          sendBusy ||
          !props.drafts.canSend(
            props.account.connection.connectionId,
            props.chat,
          )
        }
      />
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
  error: { marginTop: 8, paddingHorizontal: 20, color: "#9a2020" },
  message: {
    marginTop: 8,
    marginHorizontal: 12,
    padding: 12,
    backgroundColor: "#f1f4f6",
  },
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
