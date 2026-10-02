import type {
  LocalConnectorEvent,
  LocalRecentEventPage,
} from "@telephone/contracts/connector";
import {
  canonicalChatKey,
  sourcePartKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  readRecentConnectorEvents,
  type LinkedLocalAccount,
} from "../../connectors/runtime";
import { groupExplicitReplies } from "../../data/reply-groups";

interface RecentConversationProps {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  page: LocalRecentEventPage;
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
}

export function RecentConversation(props: r<RecentConversationProps>) {
  const [olderPage, setOlderPage] = useState<LocalRecentEventPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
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
    setLoading(false);
    setError("");
    return () => {
      if (generation.current === currentGeneration) generation.current++;
    };
  }, [props.account, props.chat, props.page]);

  const page = selectionMatches ? (olderPage ?? props.page) : props.page;
  const chatKey = canonicalChatKey(props.chat);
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
          canonicalChatKey(event.source.chat) === chatKey,
      ),
    [chatKey, page],
  );
  const replies = useMemo(() => groupExplicitReplies(events), [events]);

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
        return (
          <View key={event.sequence} style={styles.message}>
            <Text style={styles.detail}>
              {event.senderId} · Local sequence {event.sequence}
            </Text>
            <Text>{event.text}</Text>
            {event.replyTo !== undefined && (
              <Text style={styles.detail}>
                {replies.matchedSequences.has(event.sequence)
                  ? "Explicit reply target observed on this page"
                  : "Explicit reply target unresolved on this page"}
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
          </View>
        );
      })}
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
