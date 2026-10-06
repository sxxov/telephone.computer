import type {
  LocalConnectorEvent,
  LocalRecentEventPage,
  LocalSendPage,
  LocalSendCursor,
  LocalSendRecord,
  LocalReplyTarget,
} from "@telephone/contracts/connector";
import {
  canonicalChatKey,
  sourcePartKey,
  type CanonicalChatRef,
  type SourceMessageRef,
} from "@telephone/contracts/source";
import { useEffect, useMemo, useRef, useState } from "react";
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
  readRecentConnectorEvents,
  readConnectorSendStatus,
  readConnectorSendStatuses,
  readConnectorReplyTarget,
  sendConnectorMessage,
  subscribeConnectorChanges,
  type LinkedLocalAccount,
} from "../../connectors/runtime";
import { groupExplicitReplies } from "../../data/reply-groups";
import { readCommonSuggestion, type CookieClient } from "../../data/control";
import { DraftStore, type ComposerDraft } from "../../data/drafts";
import type { SuggestionState } from "@telephone/contracts/suggestions";
import { SuggestionSlot } from "./SuggestionSlot";
import { Composer } from "../composer/Composer";

interface RecentConversationProps {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  page: LocalRecentEventPage;
  drafts: wr<DraftStore>;
  activeGroupId: string | null;
  suggestion?: {
    client: CookieClient;
    origin: string;
    actorId: string;
    sessionId: string;
    groupId: string;
    accessRevision: number;
    ownerConnectionId: string;
    source: SourceMessageRef;
    batchId: string;
    bodySha256: string;
    subsetAfter: string;
    subsetThrough: string;
  };
  onClose(): void;
  onRefresh(): void;
  preparation?: {
    busy: boolean;
    status: string;
    next: boolean;
    upload: boolean;
    onPrepare(): void;
    onUpload(): void;
    onCancel(): void;
  };
  terminalRecovery?: { busy: boolean; status: string; onRecover(): void };
}

export function RecentConversation(props: r<RecentConversationProps>) {
  const [olderPage, setOlderPage] = useState<LocalRecentEventPage | null>(null);
  const [latestPage, setLatestPage] = useState<LocalRecentEventPage | null>(
    null,
  );
  const refreshLatest = useRef<wr<() => void> | null>(null);
  const sendCursor = useRef<LocalSendCursor | null>(null);
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const [quoteState, setQuoteState] = useState<{
    page: r<LocalRecentEventPage>;
    revision: number;
    values: Map<string, LocalReplyTarget>;
  } | null>(null);
  const quoteTask = useRef<wr<() => Promise<void>> | null>(null);
  const quoteReading = useRef(false);
  const sendRead = useRef(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sendPage, setSendPage] = useState<LocalSendPage | null>(null);
  const [sendBusy, setSendBusy] = useState(false);
  const [draft, setDraft] = useState<ComposerDraft>(() =>
    props.drafts.read(props.account.connection.connectionId, props.chat),
  );
  const [suggestion, setSuggestion] = useState<{
    binding: string;
    state: SuggestionState;
  } | null>(null);
  const [suggestionRefresh, setSuggestionRefresh] = useState(0);
  const suggestionRun = useRef(0);
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const [selection, setSelection] = useState({
    account: props.account,
    chat: props.chat,
    page: props.page,
  });
  const selectionMatches =
    selection.account === props.account &&
    selection.chat === props.chat &&
    selection.page === props.page;

  useEffect(() => {
    const currentGeneration = ++generation.current;
    setSelection({
      account: props.account,
      chat: props.chat,
      page: props.page,
    });
    inFlight.current = null;
    setOlderPage(null);
    setLatestPage(null);
    sendCursor.current = null;
    setLoading(false);
    setError("");
    return () => {
      if (generation.current === currentGeneration) generation.current++;
    };
  }, [props.account, props.chat, props.page]);

  const head = latestPage ?? props.page;
  const page = selectionMatches ? (olderPage ?? head) : props.page;
  const chatKey = canonicalChatKey(props.chat);
  const scopedSends =
    sendPage?.connectionId === props.account.connection.connectionId &&
    sendPage.generation === props.account.connection.generation &&
    canonicalChatKey(sendPage.chat) === chatKey
      ? sendPage
      : null;
  const currentSends = useMemo(() => {
    if (scopedSends === null) return null;
    return {
      ...scopedSends,
      items: scopedSends.items.map(
        (record: r<LocalSendRecord>): LocalSendRecord => {
          if (record.display.kind !== "canonical") return record;
          const source = record.display.event.source;
          const changes = [...page.events, ...head.events].filter(
            (
              change: r<LocalConnectorEvent>,
            ): change is Extract<
              LocalConnectorEvent,
              { kind: "message_changed" }
            > =>
              change.kind === "message_changed" &&
              canonicalChatKey(change.source.chat) === chatKey &&
              change.source.messageId === source.messageId &&
              (change.source.partId === undefined ||
                change.source.partId === source.partId),
          );
          if (
            changes.some(
              (change: r<(typeof changes)[number]>) =>
                change.change === "delete",
            )
          )
            return { ...record, display: { kind: "removed", source } };
          const latest = changes.reduce<Extract<
            LocalConnectorEvent,
            { kind: "message_changed" }
          > | null>(
            (
              current: r<
                Extract<LocalConnectorEvent, { kind: "message_changed" }>
              > | null,
              change: r<(typeof changes)[number]>,
            ) =>
              current === null ||
              BigInt(change.sequence) > BigInt(current.sequence)
                ? change
                : current,
            null,
          );
          return latest !== null &&
            BigInt(latest.sequence) > BigInt(record.display.event.sequence)
            ? {
                ...record,
                display: { kind: "canonical", event: latest, canReply: false },
              }
            : record;
        },
      ),
    };
  }, [scopedSends, page, head, chatKey]);
  const events = useMemo(
    () =>
      page.events.filter(
        (
          event: r<LocalConnectorEvent>,
        ): event is Extract<
          LocalConnectorEvent,
          { kind: "message" | "message_changed" }
        > =>
          (event.kind === "message" || event.kind === "message_changed") &&
          canonicalChatKey(event.source.chat) === chatKey &&
          ![...page.events, ...head.events].some(
            (change: r<LocalConnectorEvent>) =>
              change.kind === "message_changed" &&
              change.change === "delete" &&
              change.source.messageId === event.source.messageId &&
              canonicalChatKey(change.source.chat) === chatKey &&
              (change.source.partId === undefined ||
                change.source.partId === event.source.partId),
          ) &&
          !currentSends?.items.some((record: r<LocalSendRecord>) =>
            record.display.kind === "removed"
              ? record.display.source.messageId === event.source.messageId &&
                (record.display.source.partId === undefined ||
                  record.display.source.partId === event.source.partId)
              : record.display.kind === "canonical" &&
                sourcePartKey(record.display.event.source) ===
                  sourcePartKey(event.source),
          ),
      ),
    [chatKey, page, head, currentSends],
  );
  const replies = useMemo(() => groupExplicitReplies(events), [events]);
  const unresolvedQuotes = useMemo(() => {
    const sources = new Map<string, SourceMessageRef>();
    for (const event of events) {
      if (
        event.kind !== "message" ||
        event.replyTo === undefined ||
        replies.matchedSequences.has(event.sequence)
      )
        continue;
      sources.set(JSON.stringify(event.replyTo), event.replyTo);
    }
    return sources;
  }, [events, replies]);
  useEffect(() => {
    const currentGeneration = generation.current;
    let current = true;
    setQuoteState(null);
    if (props.account.connection.network !== "whatsapp") return;
    const task = async (): Promise<void> => {
      const values = new Map<string, LocalReplyTarget>();
      const deadline = Date.now() + 5000;
      for (const [key, source] of [...unresolvedQuotes].slice(0, 16)) {
        if (!current || generation.current !== currentGeneration) return;
        if (Date.now() >= deadline) break;
        try {
          values.set(
            key,
            await readConnectorReplyTarget(props.account.connection, source),
          );
        } catch {
          /* Keep unavailable quotes unresolved. */
        }
      }
      if (current && generation.current === currentGeneration)
        setQuoteState({ page, revision: quoteRefresh, values });
    };
    quoteTask.current = task;
    void (async () => {
      if (quoteReading.current) return;
      quoteReading.current = true;
      try {
        while (quoteTask.current !== null) {
          const next = quoteTask.current;
          quoteTask.current = null;
          await next();
        }
      } finally {
        quoteReading.current = false;
      }
    })();
    return () => {
      current = false;
      if (quoteTask.current === task) quoteTask.current = null;
    };
  }, [unresolvedQuotes, page, quoteRefresh, props.account.connection]);
  const proposed = props.suggestion;
  const visibleTarget =
    proposed === undefined
      ? undefined
      : events.find(
          (event: r<(typeof events)[number]>) =>
            event.kind === "message" &&
            sourcePartKey(event.source) === sourcePartKey(proposed.source) &&
            event.source.revisionId === proposed.source.revisionId &&
            event.generation === props.account.connection.generation,
        );
  const changedTarget =
    proposed !== undefined &&
    [...events, ...head.events].some(
      (event: r<LocalConnectorEvent>) =>
        event.kind === "message_changed" &&
        event.source.messageId === proposed.source.messageId &&
        canonicalChatKey(event.source.chat) ===
          canonicalChatKey(proposed.source.chat) &&
        (event.source.partId === undefined ||
          event.source.partId === proposed.source.partId),
    );
  const suggestionBinding =
    proposed === undefined ||
    visibleTarget === undefined ||
    changedTarget ||
    props.activeGroupId !== proposed.groupId
      ? null
      : JSON.stringify([
          proposed.actorId,
          proposed.sessionId,
          proposed.origin,
          proposed.groupId,
          proposed.accessRevision,
          props.account.connection.connectionId,
          props.account.connection.generation,
          proposed.ownerConnectionId,
          sourcePartKey(proposed.source),
          proposed.source.revisionId ?? null,
          proposed.batchId,
          proposed.bodySha256,
          proposed.subsetAfter,
          proposed.subsetThrough,
          visibleTarget.sequence,
          visibleTarget.text,
        ]);
  const bindingRef = useRef(suggestionBinding);
  bindingRef.current = suggestionBinding;

  useEffect(() => {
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

  useEffect(() => {
    const currentGeneration = generation.current;
    let current = true;
    let active = AppState.currentState === "active";
    let dirty = true;
    let reading = false;
    const drain = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      try {
        while (
          dirty &&
          current &&
          active &&
          generation.current === currentGeneration
        ) {
          dirty = false;
          try {
            const refreshed = await readRecentConnectorEvents(
              props.account.connection,
              props.account.accountId,
              null,
              40,
            );
            if (!current || generation.current !== currentGeneration) return;
            if (!active) {
              dirty = true;
              return;
            }
            setLatestPage(refreshed);
            setQuoteRefresh((revision: number) => revision + 1);
            await refreshSends(sendCursor.current);
          } catch {
            if (current && active && generation.current === currentGeneration)
              setError("Could not refresh local messages");
            dirty = true;
            return;
          }
        }
      } finally {
        reading = false;
      }
    };
    const changed = (): void => {
      dirty = true;
      void drain();
    };
    refreshLatest.current = changed;
    const subscription = subscribeConnectorChanges(
      props.account.connection,
      changed,
    );
    const foreground = AppState.addEventListener(
      "change",
      (state: r<AppStateStatus>) => {
        active = state === "active";
        if (active) changed();
      },
    );
    void drain();
    return () => {
      current = false;
      subscription.remove();
      foreground.remove();
      if (refreshLatest.current === changed) refreshLatest.current = null;
    };
  }, [props.account, props.chat, props.page]);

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
            "Send status is unresolved. Refresh saved status before sending again.",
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

  function refreshConversation(): void {
    setOlderPage(null);
    sendCursor.current = null;
    refreshLatest.current?.();
  }

  useEffect(() => {
    const run = ++suggestionRun.current;
    setSuggestion(null);
    if (suggestionBinding === null || proposed === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const binding = suggestionBinding;
    const request = {
      groupId: proposed.groupId,
      ownerConnectionId: proposed.ownerConnectionId,
      source: proposed.source,
    };
    const current = (): boolean =>
      !controller.signal.aborted &&
      suggestionRun.current === run &&
      bindingRef.current === binding;
    void readCommonSuggestion(
      proposed.client,
      proposed.origin,
      request,
      controller.signal,
      current,
    )
      .then(
        (result: r<Awaited<ReturnType<typeof readCommonSuggestion>>>) => {
          if (!current()) return;
          const target = { groupId: request.groupId, source: request.source };
          setSuggestion({
            binding,
            state:
              result.kind === "ready"
                ? {
                    kind: "ready",
                    target,
                    suggestionId: result.suggestionId,
                    text: result.text,
                  }
                : {
                    kind: "unavailable",
                    target,
                    retryable: result.kind !== "not_authorized",
                  },
          });
        },
        () => {
          if (current())
            setSuggestion({
              binding,
              state: {
                kind: "unavailable",
                target: { groupId: request.groupId, source: request.source },
                retryable: true,
              },
            });
        },
      )
      .finally(() => clearTimeout(timer));
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (suggestionRun.current === run) suggestionRun.current++;
    };
  }, [suggestionBinding, suggestionRefresh, proposed?.client]);

  async function loadOlderPage(): Promise<void> {
    const cursor = page.nextOlderThan;
    if (cursor === undefined || inFlight.current !== null) return;
    const currentGeneration = generation.current;
    inFlight.current = currentGeneration;
    setLoading(true);
    setError("");
    try {
      const olderPage = await readRecentConnectorEvents(
        props.account.connection,
        props.account.accountId,
        cursor,
        40,
      );
      if (generation.current !== currentGeneration) return;
      setOlderPage(olderPage);
    } catch {
      if (generation.current === currentGeneration) {
        setError("Could not read the next older local page");
      }
    } finally {
      if (inFlight.current === currentGeneration) inFlight.current = null;
      if (generation.current === currentGeneration) setLoading(false);
    }
  }

  function showPreviousPage(): void {
    if (inFlight.current !== null) return;
    setOlderPage(null);
    setError("");
  }

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>
        {props.chat.conversationId}
      </Text>
      <Text style={styles.detail}>
        {props.account.connection.network} · {props.account.accountId}
      </Text>
      <Text style={styles.detail}>
        This device · Local observation order, newest sequence first · Current
        page only
      </Text>
      {error !== "" && <Text style={styles.error}>{error}</Text>}
      {olderPage !== null && head !== props.page && (
        <Pressable
          accessibilityRole="button"
          onPress={showPreviousPage}
          style={styles.action}
        >
          <Text style={styles.actionText}>
            Local changes available · Return to latest messages
          </Text>
        </Pressable>
      )}
      {unresolvedQuotes.size > 16 && (
        <Text style={styles.detail}>
          Quote lookup covers sixteen distinct targets on this page. Load
          another page for remaining targets.
        </Text>
      )}
      {props.preparation !== undefined && (
        <View>
          <Pressable
            accessibilityRole="button"
            disabled={props.preparation.busy}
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
              <Text style={styles.actionText}>Upload prepared subset</Text>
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
      {events.length === 0 && (
        <Text style={styles.detail}>
          No events for this chat on this local page.
        </Text>
      )}
      {events.map((event: r<LocalConnectorEvent>) => {
        if (event.kind === "message_changed") {
          return (
            <View key={event.sequence} style={styles.message}>
              <Text>
                {event.change === "delete" ? "Deletion" : "Edit"} observed
                {event.text === undefined ? "" : `: ${event.text}`}
              </Text>
              <Text style={styles.detail}>Local sequence {event.sequence}</Text>
            </View>
          );
        }
        if (event.kind !== "message") return null;
        const observedReplies =
          replies.byTarget.get(sourcePartKey(event.source)) ?? [];
        const observedTarget = events.find(
          (candidate: r<LocalConnectorEvent>) =>
            candidate.kind === "message" &&
            replies.byTarget
              .get(sourcePartKey(candidate.source))
              ?.some(
                (reply: r<LocalConnectorEvent>) =>
                  reply.sequence === event.sequence,
              ),
        );
        const quote =
          quoteState?.page === page &&
          quoteState.revision === quoteRefresh &&
          event.replyTo !== undefined
            ? quoteState.values.get(JSON.stringify(event.replyTo))
            : undefined;
        return (
          <View key={event.sequence} style={styles.message}>
            <Text style={styles.detail}>
              {event.senderId} · Local sequence {event.sequence}
            </Text>
            <Text>{event.text}</Text>
            {props.account.connection.network === "whatsapp" && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void selectReply(event.source)}
                style={styles.back}
              >
                <Text>Reply</Text>
              </Pressable>
            )}
            {event.replyTo !== undefined && (
              <Text style={styles.detail}>
                {observedTarget?.kind === "message"
                  ? `Replying to: ${observedTarget.text}`
                  : quote?.kind === "observed"
                    ? `Replying to: ${quote.event.text}`
                    : quote?.kind === "accepted_local_send"
                      ? `Replying to your saved send: ${quote.text}`
                      : "Explicit reply target unavailable"}
              </Text>
            )}
            {observedReplies.length > 0 && (
              <View style={styles.replyList}>
                <Text style={styles.replyHeading}>
                  Observed replies on this page
                </Text>
                {observedReplies.map(
                  (reply: r<(typeof observedReplies)[number]>) => (
                    <View key={reply.sequence} style={styles.reply}>
                      <Text style={styles.detail}>
                        {reply.senderId} · Local sequence {reply.sequence}
                      </Text>
                      <Text>{reply.text}</Text>
                    </View>
                  ),
                )}
              </View>
            )}
            {suggestionBinding !== null &&
              proposed !== undefined &&
              sourcePartKey(event.source) === sourcePartKey(proposed.source) &&
              event.source.revisionId === proposed.source.revisionId && (
                <View>
                  <SuggestionSlot
                    state={
                      suggestion?.binding === suggestionBinding
                        ? suggestion.state
                        : null
                    }
                    onAccept={(
                      ready: r<Extract<SuggestionState, { kind: "ready" }>>,
                    ) => {
                      if (
                        bindingRef.current !== suggestionBinding ||
                        props.activeGroupId !== ready.target.groupId
                      )
                        return;
                      const ticket = props.drafts.beginSuggestion(
                        props.account.connection.connectionId,
                        props.chat,
                      );
                      if (
                        ticket === null ||
                        ticket.groupId !== ready.target.groupId
                      )
                        return;
                      const applied = props.drafts.applySuggestion(
                        ticket,
                        ready.text,
                      );
                      if (applied !== null) setDraft(applied);
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      setSuggestionRefresh((value: number) => value + 1)
                    }
                    style={styles.action}
                  >
                    <Text style={styles.actionText}>Refresh suggestion</Text>
                  </Pressable>
                </View>
              )}
          </View>
        );
      })}
      {currentSends?.items.map((record: r<LocalSendRecord>) => (
        <View key={record.commandId} style={styles.message}>
          <Text style={styles.detail}>
            {record.status === "source_confirmed"
              ? "Accepted by WhatsApp"
              : record.status === "outcome_unknown"
                ? "Send outcome unknown · not resent"
                : record.status === "retryable_failure" &&
                    !record.dispatchStarted
                  ? "Not sent · edit or send explicitly"
                  : record.status === "queued"
                    ? "Send pending"
                    : "Send failed"}
          </Text>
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
            <View>
              <Text>{record.display.event.text}</Text>
              {record.display.canReply && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (record.display.kind === "canonical")
                      void selectReply(record.display.event.source);
                  }}
                  style={styles.back}
                >
                  <Text>Reply</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      ))}
      {currentSends?.nextCursor !== null &&
        currentSends?.nextCursor !== undefined && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void refreshSends(currentSends.nextCursor)}
            style={styles.back}
          >
            <Text>Older sent messages</Text>
          </Pressable>
        )}
      <Pressable
        accessibilityRole="button"
        onPress={() => void refreshConversation()}
        style={styles.back}
      >
        <Text>Refresh conversation and saved sends</Text>
      </Pressable>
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
      {page.nextOlderThan !== undefined && (
        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={() => void loadOlderPage()}
          style={styles.action}
        >
          <Text style={styles.actionText}>
            {loading ? "Loading older local page…" : "Older local page"}
          </Text>
        </Pressable>
      )}
      {olderPage !== null && selectionMatches && (
        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={showPreviousPage}
          style={styles.back}
        >
          <Text>Return to selected recent page</Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        onPress={props.onRefresh}
        style={styles.back}
      >
        <Text>Refresh sample and return to chats</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={loading}
        onPress={props.onClose}
        style={styles.back}
      >
        <Text>Back to recent chats</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { width: "100%", paddingHorizontal: 20, paddingTop: 24 },
  title: { fontSize: 20, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 8, color: "#35454f" },
  error: { marginTop: 12, color: "#9a2020" },
  message: { marginTop: 12, padding: 12, backgroundColor: "#f1f4f6" },
  replyList: {
    marginTop: 10,
    borderLeftWidth: 2,
    borderColor: "#70818b",
    paddingLeft: 10,
  },
  replyHeading: { color: "#35454f", fontWeight: "600" },
  reply: { marginTop: 6 },
  action: { marginTop: 20, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16 },
  back: { marginTop: 18, padding: 10 },
});
