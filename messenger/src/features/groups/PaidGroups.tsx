import type {
  CreatePaidGroup,
  PaidGroupPage,
} from "@telephone/contracts/control";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import type { ConfiguredAuthClient } from "../../auth/client";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import {
  createPaidGroup,
  readControlMe,
  readPaidGroups,
} from "../../data/control";
import { PendingGroupCreation } from "../../data/pending-group-creation";
import { ChatSelection } from "./ChatSelection";

interface PaidGroupsProps {
  client: ConfiguredAuthClient;
  linkedAccounts: LinkedLocalAccount[];
  origin: string;
  userId: string;
  sessionId: string;
}

export function PaidGroups(props: r<PaidGroupsProps>) {
  const [groups, setGroups] = useState<PaidGroupPage["items"]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState("Loading paid groups");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [pendingIntent, setPendingIntent] = useState<CreatePaidGroup | null>(
    null,
  );
  const [creationStatus, setCreationStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const [creationReady, setCreationReady] = useState(false);
  const [creationConflict, setCreationConflict] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const run = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const creationRequest = useRef<AbortController | null>(null);
  const creationStore = useRef<PendingGroupCreation | null>(null);
  const creationInFlight = useRef<number | null>(null);
  const identity = useRef({ userId: props.userId, sessionId: props.sessionId });
  identity.current = { userId: props.userId, sessionId: props.sessionId };

  useEffect(() => {
    const generation = ++run.current;
    const controller = new AbortController();
    pending.current = controller;
    setGroups([]);
    setNext(null);
    setBusy(false);
    setStatus("Loading paid groups");
    setName("");
    setPendingIntent(null);
    setCreationStatus("");
    setCreating(false);
    setCreationReady(false);
    setCreationConflict(false);
    setSelectedGroupId(null);
    void PendingGroupCreation.open()
      .then(async (store: wr<PendingGroupCreation>) => {
        if (run.current !== generation) {
          await store.close();
          return;
        }
        creationStore.current = store;
        const intent = await store.read(props.origin, props.userId);
        if (run.current !== generation) return;
        setPendingIntent(intent);
        if (intent !== null) {
          setName(intent.name);
          setCreationStatus("Previous group creation needs confirmation");
        }
        setCreationReady(true);
      })
      .catch(() => {
        if (run.current === generation)
          setCreationStatus("Could not open local group creation record");
      });
    void (async () => {
      try {
        const me = await readControlMe(
          props.client,
          props.origin,
          controller.signal,
          () => run.current === generation,
        );
        if (me === null || me.id !== props.userId) {
          if (run.current === generation) setStatus("Session expired");
          return;
        }
        const page = await readPaidGroups(
          props.client,
          props.origin,
          null,
          controller.signal,
        );
        if (run.current !== generation) return;
        if (page === null) {
          setStatus("Session expired");
          return;
        }
        setGroups(page.items);
        setNext(page.next);
        setStatus(page.items.length === 0 ? "No paid groups yet" : "");
      } catch {
        if (run.current === generation) setStatus("Could not load paid groups");
      }
    })();
    return () => {
      run.current++;
      pending.current?.abort();
      creationRequest.current?.abort();
      const store = creationStore.current;
      creationStore.current = null;
      if (store !== null) void store.close();
    };
  }, [props.client, props.origin, props.userId, props.sessionId]);

  async function submitCreation(): Promise<void> {
    const store = creationStore.current;
    if (
      store === null ||
      creating ||
      creationConflict ||
      creationInFlight.current === run.current
    )
      return;
    const generation = run.current;
    creationInFlight.current = generation;
    setCreating(true);
    setCreationStatus("");
    try {
      const intent = await store.beginOrRead(
        props.origin,
        props.userId,
        pendingIntent?.name ?? name,
      );
      if (run.current !== generation) return;
      setPendingIntent(intent);
      setName(intent.name);
      const controller = new AbortController();
      creationRequest.current = controller;
      const result = await createPaidGroup(
        props.client,
        props.origin,
        intent,
        controller.signal,
        () =>
          run.current === generation &&
          identity.current.userId === props.userId &&
          identity.current.sessionId === props.sessionId,
      );
      if (run.current !== generation) return;
      if (result === null) {
        setCreationStatus("Account session expired; sign in again");
        return;
      }
      if (result.kind === "entitlement_required") {
        setCreationStatus(
          "An operator pilot grant is required to create a paid group",
        );
        return;
      }
      if (result.kind === "operation_conflict") {
        setCreationConflict(true);
        setCreationStatus("Group creation operation conflicted; retry stopped");
        return;
      }
      if (result.kind === "created" || result.kind === "existing") {
        setCreationStatus(`Group ${result.status}; creation confirmed`);
        try {
          await store.clear(props.origin, props.userId, intent.operationId);
        } catch {
          setCreationStatus(
            `Group ${result.status}; could not clear the local retry record`,
          );
          return;
        }
        if (run.current !== generation) return;
        setPendingIntent(null);
        setName("");
        pending.current?.abort();
        const refresh = new AbortController();
        pending.current = refresh;
        try {
          const page = await readPaidGroups(
            props.client,
            props.origin,
            null,
            refresh.signal,
          );
          if (run.current !== generation) return;
          if (page === null) {
            setStatus("Account session expired while refreshing groups");
            return;
          }
          setGroups(page.items);
          setNext(page.next);
          setStatus("");
        } catch {
          if (run.current === generation)
            setStatus("Group created; could not refresh paid groups");
        }
      }
    } catch {
      if (run.current === generation)
        setCreationStatus("Could not confirm creation; retry the same request");
    } finally {
      if (creationInFlight.current === generation)
        creationInFlight.current = null;
      if (run.current === generation) setCreating(false);
    }
  }

  async function loadMore(): Promise<void> {
    if (next === null || busy || creating) return;
    const generation = run.current;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const page = await readPaidGroups(
        props.client,
        props.origin,
        next,
        controller.signal,
      );
      if (run.current !== generation) return;
      if (page === null) {
        setStatus("Session expired");
        setGroups([]);
        setNext(null);
        return;
      }
      setGroups((current: r<PaidGroupPage["items"]>) => [
        ...current,
        ...page.items,
      ]);
      setNext(page.next);
    } catch {
      if (run.current === generation) setStatus("Could not load more groups");
    } finally {
      if (run.current === generation) setBusy(false);
    }
  }

  return (
    <View style={styles.section}>
      <Text style={styles.title}>Paid groups</Text>
      {selectedGroupId !== null && (
        <ChatSelection
          client={props.client}
          groupId={selectedGroupId}
          key={selectedGroupId}
          linkedAccounts={props.linkedAccounts}
          onClose={() => setSelectedGroupId(null)}
          origin={props.origin}
          sessionId={props.sessionId}
          userId={props.userId}
        />
      )}
      <TextInput
        accessibilityLabel="New paid group name"
        editable={creationReady && pendingIntent === null && !creating}
        maxLength={120}
        onChangeText={setName}
        placeholder="New paid group name"
        style={styles.input}
        value={name}
      />
      <Pressable
        accessibilityRole="button"
        disabled={
          !creationReady ||
          creating ||
          creationConflict ||
          (pendingIntent === null && name.trim() === "")
        }
        onPress={() => void submitCreation()}
        style={styles.action}
      >
        <Text style={styles.actionText}>
          {pendingIntent === null
            ? "Create paid group"
            : "Retry group creation"}
        </Text>
      </Pressable>
      {creationStatus !== "" && (
        <Text style={styles.detail}>{creationStatus}</Text>
      )}
      {status !== "" && <Text style={styles.detail}>{status}</Text>}
      {groups.map((group: r<PaidGroupPage["items"][number]>) => (
        <View key={group.id} style={styles.group}>
          <Text style={styles.name}>{group.name}</Text>
          <Text style={styles.detail}>
            {group.status} · {group.role}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setSelectedGroupId(group.id)}
            style={styles.action}
          >
            <Text style={styles.actionText}>Choose shared chats</Text>
          </Pressable>
        </View>
      ))}
      {next !== null && (
        <Pressable
          disabled={busy || creating}
          onPress={() => void loadMore()}
          style={styles.action}
        >
          <Text style={styles.actionText}>Load more paid groups</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { width: "100%", paddingHorizontal: 20, paddingTop: 24 },
  title: { fontSize: 20, fontWeight: "600", color: "#101820" },
  input: { marginTop: 12, borderWidth: 1, borderColor: "#70818b", padding: 12 },
  group: { marginTop: 12, padding: 12, borderWidth: 1, borderColor: "#70818b" },
  name: { fontSize: 16, fontWeight: "600" },
  detail: { marginTop: 8, color: "#35454f" },
  action: { marginTop: 16, padding: 12, backgroundColor: "#101820" },
  actionText: { color: "#ffffff", fontSize: 16 },
});
