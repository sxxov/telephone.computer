import type {
  LocalConnection,
  LocalEventPage,
} from "@telephone/contracts/connector";
import {
  canonicalChatKey,
  sourcePartKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { readConnectorEvents } from "../../connectors/runtime";
import type { LocalChatFilter, LocalGroups } from "../../data/groups";
import { groupExplicitReplies } from "../../data/reply-groups";

interface LocalInboxProps {
  connection: LocalConnection;
  accountId: string;
  filter: LocalChatFilter;
  groups: LocalGroups;
  localProfileId: string;
  onClose(): void;
}

export function LocalInbox(props: r<LocalInboxProps>) {
  const [after, setAfter] = useState("0");
  const [previousPages, setPreviousPages] = useState<string[]>([]);
  const [page, setPage] = useState<r<LocalEventPage> | null>(null);
  const [selectedChat, setSelectedChat] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [included, setIncluded] = useState<Set<string> | null>(null);
  const [editingFilter, setEditingFilter] = useState(false);
  const [updatingChat, setUpdatingChat] = useState<string | null>(null);
  const [filterError, setFilterError] = useState("");
  const filterRun = useRef(0);
  const filterWritePending = useRef(false);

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

  const chats = useMemo(() => {
    const observed = new Map<string, CanonicalChatRef>();
    for (const event of page?.events ?? []) {
      if (event.kind === "message" || event.kind === "message_changed") {
        observed.set(canonicalChatKey(event.source.chat), event.source.chat);
      }
    }
    return observed;
  }, [page]);

  useEffect(() => {
    const run = ++filterRun.current;
    setSelectedChat(null);
    setEditingFilter(false);
    setIncluded(null);
    setFilterError("");
    if (page === null) return;
    if (props.filter.kind === "all") {
      setIncluded(new Set(chats.keys()));
      return;
    }
    void Promise.all(
      [...chats].map(async ([key, chat]: r<[string, CanonicalChatRef]>) => ({
        key,
        included: await props.groups.includes(
          props.localProfileId,
          props.filter.id,
          chat,
        ),
      })),
    )
      .then((members: r<{ key: string; included: boolean }[]>) => {
        if (filterRun.current !== run) return;
        setIncluded(
          new Set(
            members
              .filter((member: r<(typeof members)[number]>) => member.included)
              .map((member: r<(typeof members)[number]>) => member.key),
          ),
        );
      })
      .catch(() => {
        if (filterRun.current === run)
          setFilterError("Could not read this local filter");
      });
    return () => {
      filterRun.current++;
    };
  }, [
    chats,
    page,
    props.filter.id,
    props.filter.kind,
    props.groups,
    props.localProfileId,
  ]);

  async function toggleIncluded(key: string, chat: r<CanonicalChatRef>) {
    if (
      props.filter.kind !== "filter" ||
      included === null ||
      filterWritePending.current
    )
      return;
    const run = filterRun.current;
    const next = !included.has(key);
    filterWritePending.current = true;
    setUpdatingChat(key);
    setFilterError("");
    try {
      const result = await props.groups.setIncluded(
        props.localProfileId,
        props.filter.id,
        chat,
        next,
      );
      if (filterRun.current !== run) return;
      if (result !== "changed") {
        setFilterError("This local filter is no longer available");
        return;
      }
      const updated = new Set(included);
      if (next) updated.add(key);
      else updated.delete(key);
      setIncluded(updated);
    } catch {
      if (filterRun.current === run)
        setFilterError("Could not update this local filter");
    } finally {
      filterWritePending.current = false;
      setUpdatingChat(null);
    }
  }

  const visibleChats = [...chats].filter(
    ([key]: r<[string, CanonicalChatRef]>) =>
      props.filter.kind === "all" ||
      editingFilter ||
      included?.has(key) === true,
  );
  const replies = page === null ? null : groupExplicitReplies(page.events);

  return (
    <View style={styles.section}>
      <Text style={styles.title}>Local {props.connection.network} inbox</Text>
      <Text style={styles.detail}>Account {props.accountId}</Text>
      <Text style={styles.detail}>Observed local events after {after}</Text>
      <Text style={styles.detail}>
        {props.filter.name} · This device · Current observed page only
      </Text>
      {error !== "" && <Text style={styles.error}>{error}</Text>}
      {filterError !== "" && <Text style={styles.error}>{filterError}</Text>}
      {page === null && error === "" && <Text>Loading local events…</Text>}
      {page !== null && (
        <>
          {chats.size === 0 && (
            <Text style={styles.detail}>
              No messages on this page. Source history import is still pending.
            </Text>
          )}
          {props.filter.kind === "filter" && (
            <Pressable
              accessibilityRole="button"
              disabled={included === null || updatingChat !== null}
              onPress={() => {
                setSelectedChat(null);
                setEditingFilter((current: boolean) => !current);
              }}
              style={styles.back}
            >
              <Text>
                {editingFilter ? "Done editing filter" : "Edit this filter"}
              </Text>
            </Pressable>
          )}
          {included === null && filterError === "" && (
            <Text style={styles.detail}>Loading local filter…</Text>
          )}
          {included !== null &&
            props.filter.kind === "filter" &&
            !editingFilter &&
            visibleChats.length === 0 &&
            chats.size > 0 && (
              <Text style={styles.detail}>
                No chats from this observed page are in this filter. Edit it to
                include a chat.
              </Text>
            )}
          {included !== null &&
            visibleChats.map(([key, chat]: r<[string, CanonicalChatRef]>) => (
              <View key={key} style={styles.chat}>
                <Pressable
                  accessibilityRole="button"
                  disabled={editingFilter}
                  onPress={() =>
                    setSelectedChat(key === selectedChat ? null : key)
                  }
                >
                  <Text style={styles.chatText}>{chat.conversationId}</Text>
                </Pressable>
                {editingFilter && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={updatingChat !== null}
                    onPress={() => void toggleIncluded(key, chat)}
                    style={styles.back}
                  >
                    <Text>
                      {included.has(key)
                        ? "Remove from filter"
                        : "Include in filter"}
                    </Text>
                  </Pressable>
                )}
              </View>
            ))}
          {selectedChat !== null &&
            !editingFilter &&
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
              disabled={updatingChat !== null}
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
              disabled={updatingChat !== null}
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
      <Pressable
        disabled={updatingChat !== null}
        onPress={props.onClose}
        style={styles.back}
      >
        <Text>Back to linked accounts</Text>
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
