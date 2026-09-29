import type {
  ChangeChatSelection,
  ChatSelectionPage,
} from "@telephone/contracts/control";
import type { LocalEventPage } from "@telephone/contracts/connector";
import type { CanonicalChatRef } from "@telephone/contracts/source";
import { canonicalChatKey } from "@telephone/contracts/source";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ConfiguredAuthClient } from "../../auth/client";
import {
  type LinkedLocalAccount,
  readConnectorEvents,
} from "../../connectors/runtime";
import {
  changeChatSelection,
  readChatSelectionPage,
  registerChatBindings,
} from "../../data/control";
import { PendingChatSelection } from "../../data/pending-chat-selection";

interface ChatSelectionProps {
  client: ConfiguredAuthClient;
  groupId: string;
  linkedAccounts: LinkedLocalAccount[];
  onClose(): void;
  origin: string;
  sessionId: string;
  userId: string;
}

type SelectionView = Omit<ChatSelectionPage, "items"> & {
  items: ChatSelectionPage["items"];
  earlierHidden: boolean;
};

export function ChatSelection(props: r<ChatSelectionProps>) {
  const [selection, setSelection] = useState<SelectionView | null>(null);
  const [pendingIntent, setPendingIntent] =
    useState<ChangeChatSelection | null>(null);
  const [selectedAccountKey, setSelectedAccountKey] = useState<string | null>(
    null,
  );
  const [localAfter, setLocalAfter] = useState("0");
  const [localReload, setLocalReload] = useState(0);
  const [localNext, setLocalNext] = useState<string | null>(null);
  const [localChats, setLocalChats] = useState<CanonicalChatRef[]>([]);
  const [registeredCount, setRegisteredCount] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replayBlocked, setReplayBlocked] = useState(false);
  const [status, setStatus] = useState("Loading shared chats");
  const [localStatus, setLocalStatus] = useState("");
  const run = useRef(0);
  const request = useRef<AbortController | null>(null);
  const store = useRef<PendingChatSelection | null>(null);
  const inFlight = useRef(false);
  const selectionRef = useRef<SelectionView | null>(null);
  const pendingRef = useRef<ChangeChatSelection | null>(null);
  const accountsRef = useRef(props.linkedAccounts);
  const selectedAccountKeyRef = useRef(selectedAccountKey);
  const identity = useRef({ userId: props.userId, sessionId: props.sessionId });
  accountsRef.current = props.linkedAccounts;
  selectedAccountKeyRef.current = selectedAccountKey;
  identity.current = { userId: props.userId, sessionId: props.sessionId };

  const selectedAccount = props.linkedAccounts.find(
    (account: r<LinkedLocalAccount>) =>
      JSON.stringify([
        account.connection.network,
        account.connection.connectionId,
        account.connection.generation,
        account.accountId,
      ]) === selectedAccountKey,
  );

  useEffect(() => {
    const generation = ++run.current;
    setReady(false);
    setPendingIntent(null);
    pendingRef.current = null;
    setReplayBlocked(false);
    selectionRef.current = null;
    setSelection(null);
    setStatus("Loading shared chats");
    void PendingChatSelection.open()
      .then(async (opened: wr<PendingChatSelection>) => {
        if (run.current !== generation) {
          await opened.close();
          return;
        }
        store.current = opened;
        const intent = await opened.read(
          props.origin,
          props.userId,
          props.groupId,
        );
        if (run.current !== generation) return;
        pendingRef.current = intent;
        setPendingIntent(intent);
        setReady(true);
        if (intent !== null)
          setStatus("A previous selection change needs confirmation");
      })
      .catch(() => {
        if (run.current === generation)
          setStatus("Could not open local selection retry record");
      });
    void loadSelection(null, false);
    return () => {
      run.current++;
      request.current?.abort();
      const opened = store.current;
      store.current = null;
      if (opened !== null) void opened.close();
    };
  }, [
    props.client,
    props.groupId,
    props.origin,
    props.userId,
    props.sessionId,
  ]);

  useEffect(() => {
    if (selectedAccount === undefined) return;
    let active = true;
    setLocalStatus("Reading this account's local events");
    void readConnectorEvents(
      selectedAccount.connection,
      selectedAccount.accountId,
      localAfter,
      100,
    )
      .then((page: r<LocalEventPage>) => {
        if (!active) return;
        setLocalChats((current: r<CanonicalChatRef[]>) => {
          const observed = new Map(
            current.map((chat: r<CanonicalChatRef>) => [
              canonicalChatKey(chat),
              chat,
            ]),
          );
          for (const event of page.events) {
            if (event.kind === "message" || event.kind === "message_changed")
              observed.set(
                canonicalChatKey(event.source.chat),
                event.source.chat,
              );
          }
          return [...observed.values()];
        });
        setLocalNext(page.next ?? null);
        setLocalStatus("");
      })
      .catch(() => {
        if (active)
          setLocalStatus("Could not read this account's local events");
      });
    return () => {
      active = false;
    };
  }, [
    selectedAccountKey,
    selectedAccount?.connection,
    selectedAccount?.accountId,
    localAfter,
    localReload,
  ]);

  async function loadSelection(after: string | null, append: boolean) {
    const generation = run.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const result = await readChatSelectionPage(
        props.client,
        props.origin,
        props.groupId,
        after,
        controller.signal,
        () =>
          run.current === generation &&
          identity.current.userId === props.userId &&
          identity.current.sessionId === props.sessionId,
      );
      if (run.current !== generation) return;
      if (result.kind !== "page") {
        selectionRef.current = null;
        setSelection(null);
        setStatus(
          result.kind === "unauthorized"
            ? "Account session expired"
            : result.kind === "forbidden"
              ? "Group access is no longer available"
              : "Group access changed; refresh shared chats",
        );
        return;
      }
      const prior = selectionRef.current;
      if (
        append &&
        prior !== null &&
        (result.page.mode !== prior.mode ||
          result.page.revision !== prior.revision ||
          result.page.access_revision !== prior.access_revision)
      ) {
        selectionRef.current = null;
        setSelection(null);
        setStatus("Group access changed while loading; refresh shared chats");
        return;
      }
      const combined =
        append && prior !== null
          ? [...prior.items, ...result.page.items]
          : result.page.items;
      const updated: SelectionView = {
        ...result.page,
        items: combined.slice(-200),
        earlierHidden:
          append && prior !== null
            ? prior.earlierHidden || combined.length > 200
            : false,
      };
      selectionRef.current = updated;
      setSelection(updated);
      if (pendingRef.current === null) setStatus("");
    } catch {
      if (run.current === generation)
        setStatus("Could not load shared chats; retry");
    }
  }

  async function submit(
    proposed: r<Omit<ChangeChatSelection, "operationId">> | null,
    addedChat: r<CanonicalChatRef> | null,
  ): Promise<void> {
    const opened = store.current;
    const current = selectionRef.current;
    if (opened === null || current === null || !ready || inFlight.current)
      return;
    const generation = run.current;
    inFlight.current = true;
    setBusy(true);
    setStatus("");
    const controller = new AbortController();
    request.current = controller;
    let accountForAdd: LinkedLocalAccount | undefined;
    try {
      if (proposed !== null && addedChat !== null) {
        const account = selectedAccount;
        const stillOpen = accountsRef.current.some(
          (candidate: r<LinkedLocalAccount>) =>
            candidate.connection.network === account?.connection.network &&
            candidate.connection.connectionId ===
              account?.connection.connectionId &&
            candidate.connection.generation ===
              account?.connection.generation &&
            candidate.accountId === account?.accountId,
        );
        if (
          account === undefined ||
          !stillOpen ||
          addedChat.network !== account.connection.network ||
          addedChat.accountId !== account.accountId
        ) {
          setStatus("Select the current source account before adding its chat");
          return;
        }
        accountForAdd = account;
        const registered = await registerChatBindings(
          props.client,
          props.origin,
          { chats: [addedChat] },
          controller.signal,
          () =>
            run.current === generation &&
            accountsRef.current.includes(account) &&
            selectedAccountKeyRef.current === selectedAccountKey &&
            identity.current.userId === props.userId &&
            identity.current.sessionId === props.sessionId,
        );
        if (registered.kind !== "registered") {
          setStatus(
            registered.kind === "unauthorized"
              ? "Account session expired"
              : "Group entitlement is required to register this chat",
          );
          return;
        }
      }
      const intent =
        proposed === null
          ? pendingIntent
          : await opened.beginOrRead(
              props.origin,
              props.userId,
              props.groupId,
              proposed,
            );
      if (intent === null || run.current !== generation) return;
      if (proposed === null && intent.add !== undefined) {
        const account = selectedAccount;
        if (
          account === undefined ||
          !accountsRef.current.includes(account) ||
          intent.add.some(
            (chat: r<CanonicalChatRef>) =>
              chat.network !== account.connection.network ||
              chat.accountId !== account.accountId,
          )
        ) {
          setStatus("Select the linked source account to retry this add");
          return;
        }
        accountForAdd = account;
      }
      pendingRef.current = intent;
      setPendingIntent(intent);
      const result = await changeChatSelection(
        props.client,
        props.origin,
        props.groupId,
        intent,
        controller.signal,
        () =>
          run.current === generation &&
          identity.current.userId === props.userId &&
          identity.current.sessionId === props.sessionId &&
          (accountForAdd === undefined ||
            (accountsRef.current.includes(accountForAdd) &&
              selectedAccountKeyRef.current === selectedAccountKey)),
      );
      if (run.current !== generation) return;
      if (result.kind === "changed" || result.kind === "existing") {
        try {
          await opened.clear(
            props.origin,
            props.userId,
            props.groupId,
            intent.operationId,
          );
        } catch {
          setStatus("Selection confirmed; could not clear local retry record");
          return;
        }
        if (run.current !== generation) return;
        pendingRef.current = null;
        setPendingIntent(null);
        setStatus("Selection confirmed; refreshing shared chats");
        await loadSelection(null, false);
      } else if (result.kind === "revision_conflict") {
        await opened.clear(
          props.origin,
          props.userId,
          props.groupId,
          intent.operationId,
        );
        if (run.current !== generation) return;
        pendingRef.current = null;
        setPendingIntent(null);
        await loadSelection(null, false);
        setStatus("Selection changed elsewhere; review it and save again");
      } else if (
        result.kind === "unknown_chat" ||
        result.kind === "invalid_selection"
      ) {
        await opened.clear(
          props.origin,
          props.userId,
          props.groupId,
          intent.operationId,
        );
        if (run.current !== generation) return;
        pendingRef.current = null;
        setPendingIntent(null);
        setStatus("Selection was rejected; review the chat and save again");
      } else {
        if (result.kind === "operation_conflict") setReplayBlocked(true);
        setStatus(
          result.kind === "operation_conflict"
            ? "Selection operation conflicted; retry stopped"
            : result.kind === "unauthorized"
              ? "Account session expired"
              : result.kind === "not_authorized"
                ? "Group access is no longer available"
                : "Selection could not be confirmed",
        );
        if (
          result.kind === "not_authorized" ||
          result.kind === "unauthorized"
        ) {
          selectionRef.current = null;
          setSelection(null);
        }
      }
    } catch {
      if (run.current === generation)
        setStatus("Could not confirm selection; retry the same request");
    } finally {
      if (run.current === generation) setBusy(false);
      inFlight.current = false;
    }
  }

  async function registerObserved(): Promise<void> {
    const account = selectedAccount;
    if (
      account === undefined ||
      busy ||
      inFlight.current ||
      registeredCount >= localChats.length
    )
      return;
    const generation = run.current;
    inFlight.current = true;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const batch = localChats.slice(registeredCount, registeredCount + 100);
      const result = await registerChatBindings(
        props.client,
        props.origin,
        { chats: batch },
        controller.signal,
        () =>
          run.current === generation &&
          accountsRef.current.includes(account) &&
          selectedAccountKeyRef.current === selectedAccountKey &&
          identity.current.userId === props.userId &&
          identity.current.sessionId === props.sessionId,
      );
      if (run.current !== generation) return;
      if (result.kind === "registered") {
        setRegisteredCount(registeredCount + batch.length);
        setStatus("Observed chats registered; refreshing shared chats");
        await loadSelection(null, false);
      } else {
        setStatus(
          result.kind === "unauthorized"
            ? "Account session expired"
            : "Group entitlement is required to register chats",
        );
      }
    } catch {
      if (run.current === generation)
        setStatus("Could not register observed chats; retry");
    } finally {
      if (run.current === generation) setBusy(false);
      inFlight.current = false;
    }
  }

  return (
    <View style={styles.section}>
      <Text style={styles.title}>Shared chat selection</Text>
      <Text style={styles.detail}>
        Members can see eligible memories from selected chats, not raw messages.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={props.onClose}
        style={styles.action}
      >
        <Text style={styles.actionText}>Close chat selection</Text>
      </Pressable>
      {status !== "" && <Text style={styles.detail}>{status}</Text>}
      {pendingIntent !== null && (
        <Pressable
          accessibilityRole="button"
          disabled={!ready || busy || replayBlocked || selection === null}
          onPress={() => void submit(null, null)}
          style={styles.action}
        >
          <Text style={styles.actionText}>Retry pending selection change</Text>
        </Pressable>
      )}
      {selection === null ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void loadSelection(null, false)}
          style={styles.action}
        >
          <Text style={styles.actionText}>Refresh shared chats</Text>
        </Pressable>
      ) : (
        <>
          <Text style={styles.detail}>
            {selection.mode === "all"
              ? "Select All includes all current and future owner chats, including other source accounts."
              : "Explicit selection includes only chosen chats."}
          </Text>
          {selection.earlierHidden && (
            <>
              <Text style={styles.detail}>
                Earlier assigned chats are hidden from this 200-row window.
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void loadSelection(null, false)}
                style={styles.action}
              >
                <Text style={styles.actionText}>Show first assigned chats</Text>
              </Pressable>
            </>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={!ready || busy || pendingIntent !== null}
            onPress={() =>
              void submit(
                {
                  expectedRevision: selection.revision,
                  mode: selection.mode === "all" ? "explicit" : "all",
                },
                null,
              )
            }
            style={styles.action}
          >
            <Text style={styles.actionText}>
              {selection.mode === "all"
                ? "Stop including future chats"
                : "Select all current and future chats"}
            </Text>
          </Pressable>
          {selection.items.map(
            (item: r<ChatSelectionPage["items"][number]>) => (
              <View key={item.chat_key} style={styles.chat}>
                <Text style={styles.detail}>
                  {item.network} · {item.account_id} · {item.conversation_id}
                  {item.active === 0 ? " · removed" : " · selected"}
                </Text>
                {item.active === 1 && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={!ready || busy || pendingIntent !== null}
                    onPress={() =>
                      void submit(
                        {
                          expectedRevision: selection.revision,
                          remove: [
                            {
                              network: item.network,
                              accountId: item.account_id,
                              ...(item.realm_id === null
                                ? {}
                                : { realmId: item.realm_id }),
                              conversationId: item.conversation_id,
                            },
                          ],
                        },
                        null,
                      )
                    }
                    style={styles.action}
                  >
                    <Text style={styles.actionText}>Remove this chat</Text>
                  </Pressable>
                )}
              </View>
            ),
          )}
          {selection.next !== null && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void loadSelection(selection.next, true)}
              style={styles.action}
            >
              <Text style={styles.actionText}>Load more assigned chats</Text>
            </Pressable>
          )}
        </>
      )}
      <Text style={styles.title}>This device's observed chats</Text>
      <Text style={styles.detail}>
        Local event pages are partial. Empty or unimported chats may not appear
        yet.
      </Text>
      {localStatus !== "" && <Text style={styles.detail}>{localStatus}</Text>}
      {props.linkedAccounts.map((account: r<LinkedLocalAccount>) => {
        const key = JSON.stringify([
          account.connection.network,
          account.connection.connectionId,
          account.connection.generation,
          account.accountId,
        ]);
        return (
          <Pressable
            accessibilityRole="button"
            key={key}
            onPress={() => {
              setSelectedAccountKey(key);
              setLocalAfter("0");
              setLocalNext(null);
              setLocalChats([]);
              setRegisteredCount(0);
              setLocalReload((current: number) => current + 1);
            }}
            style={styles.action}
          >
            <Text style={styles.actionText}>
              {account.connection.network} · {account.accountId}
              {selectedAccountKey === key ? " · open" : ""}
            </Text>
          </Pressable>
        );
      })}
      {selectedAccount !== undefined && (
        <>
          {localChats.map((chat: r<CanonicalChatRef>) => {
            const assigned = selection?.items.some(
              (item: r<ChatSelectionPage["items"][number]>) =>
                item.chat_key === canonicalChatKey(chat) && item.active === 1,
            );
            return (
              <View key={canonicalChatKey(chat)} style={styles.chat}>
                <Text style={styles.detail}>{chat.conversationId}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={
                    !ready ||
                    busy ||
                    selection === null ||
                    selection.mode === "all" ||
                    pendingIntent !== null ||
                    assigned === true
                  }
                  onPress={() =>
                    selection !== null &&
                    void submit(
                      { expectedRevision: selection.revision, add: [chat] },
                      chat,
                    )
                  }
                  style={styles.action}
                >
                  <Text style={styles.actionText}>
                    {assigned ? "Already selected" : "Add this chat"}
                  </Text>
                </Pressable>
              </View>
            );
          })}
          {localNext !== null && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (localChats.length >= 300) {
                  setLocalChats([]);
                  setRegisteredCount(0);
                }
                setLocalAfter(localNext);
              }}
              style={styles.action}
            >
              <Text style={styles.actionText}>
                {localChats.length >= 300
                  ? "Read next local window"
                  : "Read more local events"}
              </Text>
            </Pressable>
          )}
          {selection?.mode === "all" && registeredCount < localChats.length && (
            <Pressable
              accessibilityRole="button"
              disabled={busy || pendingIntent !== null}
              onPress={() => void registerObserved()}
              style={styles.action}
            >
              <Text style={styles.actionText}>
                Register up to 100 observed chats for Select All
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: 20,
    padding: 12,
    borderWidth: 1,
    borderColor: "#70818b",
  },
  title: { marginTop: 12, fontSize: 18, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 8, color: "#35454f" },
  chat: { marginTop: 8, padding: 8, borderWidth: 1, borderColor: "#70818b" },
  action: { marginTop: 8, padding: 10, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16 },
});
