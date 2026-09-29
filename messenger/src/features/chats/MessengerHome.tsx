import { useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import type { LinkedLocalAccount } from "../../connectors/runtime";
import { type LocalChatFilter, type LocalGroups } from "../../data/groups";
import { LocalInbox } from "../conversation/LocalInbox";

const LOCAL_PROFILE_ID = "device-local-profile-v1";

interface MessengerHomeProps {
  linkedAccounts: readonly LinkedLocalAccount[];
  inventoryStatus: string;
  groups: LocalGroups | null;
  groupsUnavailable: boolean;
  onConnections(): void;
}

function accountKey(account: r<LinkedLocalAccount>): string {
  return `${account.connection.network}:${account.accountId}`;
}

export function MessengerHome(props: r<MessengerHomeProps>) {
  const { height } = useWindowDimensions();
  const [filters, setFilters] = useState<LocalChatFilter[]>([]);
  const [selectedFilterId, setSelectedFilterId] = useState("all-chats");
  const [selectedAccountKey, setSelectedAccountKey] = useState<string | null>(
    null,
  );
  const [newFilterName, setNewFilterName] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const operationInFlight = useRef(false);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    let active = true;
    const opened = props.groups;
    setFilters([]);
    if (opened === null) {
      setStatus(
        props.groupsUnavailable
          ? "Local filters are unavailable"
          : "Loading local filters",
      );
      return () => {
        active = false;
        if (generation.current === currentGeneration) generation.current += 1;
      };
    }

    setStatus("Loading local filters");
    void opened
      .list(LOCAL_PROFILE_ID)
      .then((nextFilters: r<LocalChatFilter[]>) => {
        if (!active || generation.current !== currentGeneration) return;
        setFilters([...nextFilters]);
        setSelectedFilterId((selectedId: string) =>
          nextFilters.some(
            (filter: r<LocalChatFilter>) => filter.id === selectedId,
          )
            ? selectedId
            : "all-chats",
        );
        setStatus("");
      })
      .catch(() => {
        if (active && generation.current === currentGeneration) {
          setStatus("Local filters are unavailable");
        }
      });
    return () => {
      active = false;
      if (generation.current === currentGeneration) generation.current += 1;
    };
  }, [props.groups, props.groupsUnavailable]);

  const selectedFilter =
    filters.find(
      (filter: r<LocalChatFilter>) => filter.id === selectedFilterId,
    ) ??
    filters[0] ??
    null;
  const selectedAccount =
    props.linkedAccounts.find(
      (account: r<LinkedLocalAccount>) =>
        accountKey(account) === selectedAccountKey,
    ) ?? null;

  async function reloadFilters(
    opened: r<LocalGroups>,
    currentGeneration: number,
  ): Promise<void> {
    const nextFilters = await opened.list(LOCAL_PROFILE_ID);
    if (props.groups !== opened || generation.current !== currentGeneration) {
      return;
    }
    setFilters(nextFilters);
    setSelectedFilterId((selectedId: string) =>
      nextFilters.some((filter: r<LocalChatFilter>) => filter.id === selectedId)
        ? selectedId
        : "all-chats",
    );
  }

  async function createFilter(): Promise<void> {
    const opened = props.groups;
    const currentGeneration = generation.current;
    const name = newFilterName.trim();
    if (opened === null || operationInFlight.current) return;
    if (name.length === 0 || name.length > 120) {
      setStatus("Filter name must be between 1 and 120 characters");
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setStatus("Creating local filter");
    try {
      const id = await opened.create(LOCAL_PROFILE_ID, name);
      await reloadFilters(opened, currentGeneration);
      if (props.groups === opened && generation.current === currentGeneration) {
        setSelectedFilterId(id);
        setNewFilterName("");
        setStatus("");
      }
    } catch {
      if (generation.current === currentGeneration) {
        setStatus("Could not create local filter");
      }
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  }

  async function deleteFilter(filterId: string): Promise<void> {
    const opened = props.groups;
    const currentGeneration = generation.current;
    if (
      opened === null ||
      operationInFlight.current ||
      filterId === "all-chats"
    ) {
      return;
    }
    operationInFlight.current = true;
    setBusy(true);
    setStatus("Deleting local filter");
    try {
      const result = await opened.delete(LOCAL_PROFILE_ID, filterId);
      await reloadFilters(opened, currentGeneration);
      if (props.groups === opened && generation.current === currentGeneration) {
        setStatus(result === "deleted" ? "Local filter deleted" : "");
      }
    } catch {
      if (generation.current === currentGeneration) {
        setStatus("Could not delete local filter");
      }
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        Chats
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: drawerOpen }}
        onPress={() => setDrawerOpen((open: boolean) => !open)}
        style={styles.drawerToggle}
      >
        <Text style={styles.drawerToggleText}>
          {drawerOpen
            ? "Close filters"
            : `Filters · ${selectedFilter?.name ?? "All Chats"}`}
        </Text>
      </Pressable>
      {drawerOpen && (
        <View accessibilityLabel="Local chat filters" style={styles.drawer}>
          <Text style={styles.sectionTitle}>Local filters</Text>
          <Text style={styles.detail}>
            Filters stay on this device when you sign in or out.
          </Text>
          <ScrollView
            nestedScrollEnabled
            style={[
              styles.filterList,
              { maxHeight: Math.max(96, height * 0.3) },
            ]}
          >
            {filters.map((filter: r<LocalChatFilter>) => (
              <View key={filter.id} style={styles.filterRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    selected: filter.id === selectedFilterId,
                  }}
                  disabled={busy}
                  onPress={() => {
                    setSelectedFilterId(filter.id);
                    setDrawerOpen(false);
                  }}
                  style={styles.filterButton}
                >
                  <Text style={styles.filterText}>{filter.name}</Text>
                </Pressable>
                {filter.kind === "filter" && (
                  <Pressable
                    accessibilityLabel={`Delete ${filter.name}`}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void deleteFilter(filter.id)}
                    style={styles.deleteButton}
                  >
                    <Text style={styles.deleteText}>Delete</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </ScrollView>
          <View style={styles.createRow}>
            <TextInput
              accessibilityLabel="New local filter name"
              editable={props.groups !== null && !busy}
              maxLength={120}
              onChangeText={setNewFilterName}
              onSubmitEditing={() => void createFilter()}
              placeholder="New filter"
              returnKeyType="done"
              style={styles.input}
              value={newFilterName}
            />
            <Pressable
              accessibilityRole="button"
              disabled={
                props.groups === null || busy || newFilterName.trim() === ""
              }
              onPress={() => void createFilter()}
              style={styles.createButton}
            >
              <Text style={styles.createText}>Create</Text>
            </Pressable>
          </View>
        </View>
      )}

      {status !== "" && (
        <Text accessibilityLiveRegion="polite" style={styles.detail}>
          {status}
        </Text>
      )}
      <Text style={styles.sectionTitle}>Linked accounts</Text>
      <Text style={styles.detail}>{props.inventoryStatus}</Text>
      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentBody}
      >
        {props.linkedAccounts.map((account: r<LinkedLocalAccount>) => (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{
              selected: accountKey(account) === selectedAccountKey,
            }}
            key={accountKey(account)}
            onPress={() => setSelectedAccountKey(accountKey(account))}
            style={styles.accountButton}
          >
            <Text style={styles.accountText}>
              {account.connection.network} · {account.accountId}
            </Text>
          </Pressable>
        ))}
        {props.linkedAccounts.length === 0 && (
          <Text style={styles.detail}>
            No linked accounts are available yet.
          </Text>
        )}
        {props.linkedAccounts.length > 0 && (
          <Text style={styles.detail}>
            Showing linked accounts available on this device.
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={props.onConnections}
          style={styles.linkButton}
        >
          <Text style={styles.linkText}>Connections</Text>
        </Pressable>
        {selectedAccount !== null &&
          selectedFilter !== null &&
          props.groups !== null && (
            <LocalInbox
              key={`${accountKey(selectedAccount)}:${selectedFilter.id}`}
              accountId={selectedAccount.accountId}
              connection={selectedAccount.connection}
              filter={selectedFilter}
              groups={props.groups}
              localProfileId={LOCAL_PROFILE_ID}
              onClose={() => setSelectedAccountKey(null)}
            />
          )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    width: "100%",
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  title: { fontSize: 24, fontWeight: "600", color: "#101820" },
  drawerToggle: {
    minHeight: 48,
    justifyContent: "center",
    marginTop: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: "#f1f4f6",
  },
  drawerToggleText: { fontSize: 16, color: "#101820" },
  drawer: {
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#f1f4f6",
  },
  sectionTitle: {
    marginTop: 16,
    fontSize: 17,
    fontWeight: "600",
    color: "#101820",
  },
  filterRow: { flexDirection: "row", alignItems: "center", marginTop: 6 },
  filterList: { marginTop: 8 },
  filterButton: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  filterText: { fontSize: 16, color: "#101820" },
  deleteButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  deleteText: { color: "#9a2020", fontSize: 14 },
  createRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 8,
  },
  input: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 16,
  },
  createButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "#101820",
  },
  createText: { color: "#ffffff", fontSize: 15 },
  detail: { marginTop: 8, color: "#35454f", fontSize: 15 },
  content: { flex: 1, marginTop: 8 },
  contentBody: { paddingBottom: 24 },
  accountButton: {
    minHeight: 48,
    justifyContent: "center",
    marginTop: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 10,
  },
  accountText: { fontSize: 16, color: "#101820" },
  linkButton: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    marginTop: 8,
    paddingHorizontal: 12,
  },
  linkText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
});
