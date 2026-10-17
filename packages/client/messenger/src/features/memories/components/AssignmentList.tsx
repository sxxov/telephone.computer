import { FlashList } from "@shopify/flash-list";
import type { ReactElement } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { CardRow } from "../../../ui/components/CardRow";
import { ListRow } from "../../../ui/components/ListRow";
import { useTheme } from "../../../ui/theme/useTheme";
import type { BrowserList } from "../api";
import type { SharedAssignment } from "../requests";
import { dayLabel } from "../results";
import { ListState, type ListStateProps } from "./ListState";
import { positionOf } from "./positions";

export type AssignmentListProps = {
  assignments: BrowserList<SharedAssignment>;
  /** Each member's name by tenant id, as far as the member list was read. */
  names: ReadonlyMap<string, string | null>;
  ownId: string;
  header: ReactElement | null;
  /** The time the rows are drawn at, for the year of their dates. */
  now: number;
  onOpen: (assignment: r<SharedAssignment>) => void;
};

function sharer(props: r<AssignmentListProps>, tenantId: string): string {
  if (tenantId === props.ownId) return "You";
  return props.names.get(tenantId) ?? "A member";
}

function stateOf(
  props: r<AssignmentListProps>,
): Pick<ListStateProps, "state" | "text"> {
  const { list } = props.assignments;
  if (props.assignments.failed)
    return { state: "failed", text: "Shared chats could not be read." };
  switch (list.kind) {
    case "loading":
      return { state: "loading", text: "Reading shared chats…" };
    case "changed":
      return { state: "loading", text: "Access changed. Reading again…" };
    case "unavailable":
      return { state: "empty", text: list.text };
    case "ready":
      return {
        state: "empty",
        text: "No member shares a chat with this group yet.",
      };
  }
}

/**
 * The chats members share with a paid group (C17). A member's chats are
 * never named to others: each row is a chat, or all of a member's chats, with
 * the day it was shared on the phone's calendar. A row is a full-height button
 * with the system's press highlight and a disclosure chevron.
 */
export function AssignmentList(props: r<AssignmentListProps>) {
  const theme = useTheme();
  const { assignments } = props;
  const rows = assignments.list.kind === "ready" ? assignments.list.rows : [];
  return (
    <FlashList
      data={rows}
      keyExtractor={(row: r<SharedAssignment>) => row.assignmentId}
      renderItem={({
        item,
        index,
      }: r<{ item: SharedAssignment; index: number }>) => (
        <CardRow position={positionOf(index, rows.length)}>
          <ListRow
            title={`${sharer(props, item.memberTenantId)}: ${item.mode === "select_all" ? "all chats" : "one chat"}`}
            subtitle={`Shared ${dayLabel(item.assignedAt, props.now)}`}
            chevron
            onPress={() => props.onOpen(item)}
          />
        </CardRow>
      )}
      onEndReached={assignments.hasMore ? assignments.loadMore : undefined}
      onEndReachedThreshold={0.5}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        padding: theme.space.lg,
        paddingBottom: theme.space.xxxl,
      }}
      ListHeaderComponent={props.header}
      ListEmptyComponent={
        <ListState
          {...stateOf(props)}
          {...(assignments.failed ? { onRetry: assignments.retry } : {})}
        />
      }
      ListFooterComponent={
        assignments.loadingMore ? (
          <View style={{ paddingVertical: theme.space.lg }}>
            <ActivityLabel role="caption" label="Reading more shared chats…" />
          </View>
        ) : null
      }
    />
  );
}
