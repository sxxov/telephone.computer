import type {
  LocalConnection,
  LocalEventPage,
} from "@telephone/contracts/connector";
import { canonicalChatKey, sourcePartKey } from "@telephone/contracts/source";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { readConnectorEvents } from "../../connectors/runtime";
import { groupExplicitReplies } from "../../data/reply-groups";

interface LocalInboxProps {
  connection: LocalConnection;
  accountId: string;
  onClose(): void;
}

export function LocalInbox(props: r<LocalInboxProps>) {
  const [after, setAfter] = useState("0");
  const [previousPages, setPreviousPages] = useState<string[]>([]);
  const [page, setPage] = useState<r<LocalEventPage> | null>(null);
  const [selectedChat, setSelectedChat] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setPage(null);
    setError("");
    void readConnectorEvents(props.connection, props.accountId, after, 100)
      .then((next: r<LocalEventPage>) => {
        if (active) setPage(next);
      })
      .catch(() => {
        if (active) setError("Could not read this account's local events");
      });
    return () => {
      active = false;
    };
  }, [props.connection, props.accountId, after]);

  const chats = new Map<string, string>();
  for (const event of page?.events ?? []) {
    if (event.kind === "message" || event.kind === "message_changed") {
      chats.set(
        canonicalChatKey(event.source.chat),
        event.source.chat.conversationId,
      );
    }
  }
  const replies = page === null ? null : groupExplicitReplies(page.events);

  return (
    <View style={styles.section}>
      <Text style={styles.title}>Local {props.connection.network} inbox</Text>
      <Text style={styles.detail}>Account {props.accountId}</Text>
      <Text style={styles.detail}>Observed local events after {after}</Text>
      {error !== "" && <Text style={styles.error}>{error}</Text>}
      {page === null && error === "" && <Text>Loading local events…</Text>}
      {page !== null && (
        <>
          {chats.size === 0 && (
            <Text style={styles.detail}>
              No messages on this page. Source history import is still pending.
            </Text>
          )}
          {[...chats].map((entry: r<[string, string]>) => (
            <Pressable
              accessibilityRole="button"
              key={entry[0]}
              onPress={() =>
                setSelectedChat(entry[0] === selectedChat ? null : entry[0])
              }
              style={styles.chat}
            >
              <Text style={styles.chatText}>{entry[1]}</Text>
            </Pressable>
          ))}
          {selectedChat !== null &&
            page.events
              .filter(
                (event: r<(typeof page.events)[number]>) =>
                  (event.kind === "message" ||
                    event.kind === "message_changed") &&
                  canonicalChatKey(event.source.chat) === selectedChat,
              )
              .map((event: r<(typeof page.events)[number]>) => {
                if (event.kind === "message") {
                  const observedReplies =
                    replies?.byTarget.get(sourcePartKey(event.source)) ?? [];
                  return (
                    <View key={event.sequence} style={styles.message}>
                      <Text style={styles.detail}>
                        {event.senderId} · {event.sourceTimestamp}
                      </Text>
                      <Text>{event.text}</Text>
                      {event.replyTo !== undefined && (
                        <Text style={styles.detail}>
                          {replies?.matchedSequences.has(event.sequence)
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
                                  {reply.senderId} · {reply.sourceTimestamp}
                                </Text>
                                <Text>{reply.text}</Text>
                              </View>
                            ),
                          )}
                        </View>
                      )}
                    </View>
                  );
                }
                if (event.kind !== "message_changed") return null;
                return (
                  <View key={event.sequence} style={styles.message}>
                    <Text>
                      {event.change === "delete" ? "Deletion" : "Edit"} observed
                      {event.text === undefined ? "" : `: ${event.text}`}
                    </Text>
                  </View>
                );
              })}
          {page.next !== undefined && (
            <Pressable
              onPress={() => {
                setSelectedChat(null);
                setPreviousPages((current: r<string[]>) => [...current, after]);
                setAfter(page.next ?? "0");
              }}
              style={styles.action}
            >
              <Text style={styles.actionText}>Load next local page</Text>
            </Pressable>
          )}
          {previousPages.length > 0 && (
            <Pressable
              onPress={() => {
                setSelectedChat(null);
                setAfter(previousPages[previousPages.length - 1] ?? "0");
                setPreviousPages((current: r<string[]>) =>
                  current.slice(0, -1),
                );
              }}
              style={styles.back}
            >
              <Text>Previous local page</Text>
            </Pressable>
          )}
        </>
      )}
      <Pressable onPress={props.onClose} style={styles.back}>
        <Text>Back to connections</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { width: "100%", paddingHorizontal: 20, paddingTop: 24 },
  title: { fontSize: 20, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 8, color: "#35454f" },
  error: { marginTop: 12, color: "#9a2020" },
  chat: { marginTop: 12, padding: 12, borderWidth: 1, borderColor: "#70818b" },
  chatText: { fontSize: 16 },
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
