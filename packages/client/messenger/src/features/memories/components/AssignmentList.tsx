import { FlashList } from "@shopify/flash-list";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { BrowserList } from "../api";
import type { SharedAssignment } from "../requests";

export type AssignmentListProps = {
  assignments: BrowserList<SharedAssignment>;
  /** Each member's name by tenant id, as far as the member list was read. */
  names: ReadonlyMap<string, string | null>;
  ownId: string;
  header: ReactElement | null;
  onOpen: (assignment: r<SharedAssignment>) => void;
};

function sharer(props: r<AssignmentListProps>, tenantId: string): string {
  if (tenantId === props.ownId) return "You";
  return props.names.get(tenantId) ?? "A member";
}

function stateText(props: r<AssignmentListProps>): string {
  const { list } = props.assignments;
  if (props.assignments.failed)
    return "Shared chats could not be read. Try again";
  switch (list.kind) {
    case "loading":
      return "Reading shared chats…";
    case "changed":
      return "Access changed. Reading again…";
    case "unavailable":
      return list.text;
    case "ready":
      return "No member shares a chat with this group yet.";
  }
}

/**
 * The chats members share with a paid group (C17). A member's chats are
 * never named to others: each row is a chat, or all of a member's chats.
 */
export function AssignmentList(props: r<AssignmentListProps>) {
  const { assignments } = props;
  const rows = assignments.list.kind === "ready" ? assignments.list.rows : [];
  return (
    <FlashList
      data={rows}
      keyExtractor={(row) => row.assignmentId}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          onPress={() => props.onOpen(item)}
          style={styles.row}
        >
          <Text style={styles.title}>
            {sharer(props, item.memberTenantId)}:{" "}
            {item.mode === "select_all" ? "all chats" : "one chat"}
          </Text>
          <Text style={styles.meta}>
            Shared {new Date(item.assignedAt).toISOString().slice(0, 10)}
          </Text>
        </Pressable>
      )}
      onEndReached={assignments.hasMore ? assignments.loadMore : undefined}
      onEndReachedThreshold={0.5}
      ListHeaderComponent={props.header}
      ListEmptyComponent={
        <Pressable
          accessibilityRole={assignments.failed ? "button" : "text"}
          disabled={!assignments.failed}
          onPress={assignments.retry}
        >
          <Text style={styles.detail}>{stateText(props)}</Text>
        </Pressable>
      }
      ListFooterComponent={
        assignments.loadingMore ? (
          <View>
            <Text style={styles.detail}>Reading more shared chats…</Text>
          </View>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#aab6bd",
  },
  title: { color: "#101820", fontSize: 16, fontWeight: "600" },
  meta: { marginTop: 2, color: "#35454f", fontSize: 13 },
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
});
