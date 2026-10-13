import { canonicalChatKey } from "@common/contracts/source";
import type { ChatListRow } from "../chats/merge";
import type { SelectionRead } from "./selection";

/** The group the chat list shows: All Chats, a local filter or a paid group. */
export type GroupView =
  | { kind: "all" }
  | { kind: "local"; filterId: string }
  | { kind: "paid"; groupId: string };

/** Which chats a view holds, as far as it is known. */
export type Membership =
  /** All Chats, or a paid group with Select All. */
  | { kind: "every" }
  /** Local filters list canonical keys; paid groups list chat keys. */
  | {
      kind: "listed";
      keys: ReadonlySet<string>;
      by: "canonical" | "chat_key";
      complete: boolean;
    }
  | { kind: "pending" }
  | { kind: "unavailable"; reason: string };

export function localMembership(
  keys: ReadonlySet<string> | undefined,
  failed: boolean,
): Membership {
  if (failed)
    return { kind: "unavailable", reason: "Could not read this local filter." };
  return keys === undefined
    ? { kind: "pending" }
    : { kind: "listed", keys, by: "canonical", complete: true };
}

export function paidMembership(
  read: r<SelectionRead>,
  failed: boolean,
): Membership {
  if (failed)
    return {
      kind: "unavailable",
      reason: "Could not read this group's chats. Try again.",
    };
  switch (read.kind) {
    case "loading":
    case "changed":
      return { kind: "pending" };
    case "not_authorized":
      return {
        kind: "unavailable",
        reason: "You no longer have access to this group.",
      };
    case "ready":
      return read.selection.mode === "all"
        ? { kind: "every" }
        : {
            kind: "listed",
            keys: read.selection.keys,
            by: "chat_key",
            complete: read.selection.complete,
          };
  }
}

function rowKey(row: r<ChatListRow>, by: "canonical" | "chat_key"): string {
  return by === "chat_key" ? row.chatKey : canonicalChatKey(row.chat);
}

/** The loaded chats a view shows; nothing until its members are known. */
export function visibleRows(
  rows: readonly r<ChatListRow>[],
  membership: r<Membership>,
): readonly r<ChatListRow>[] {
  switch (membership.kind) {
    case "every":
      return rows;
    case "listed":
      return rows.filter((row: r<ChatListRow>) =>
        membership.keys.has(rowKey(row, membership.by)),
      );
    case "pending":
    case "unavailable":
      return [];
  }
}

/** What an empty view says, so an unread view never looks empty. */
export function emptyText(
  view: r<GroupView>,
  membership: r<Membership>,
  listed: number,
): string {
  if (membership.kind === "pending") return "Checking this group's chats…";
  if (membership.kind === "unavailable") return membership.reason;
  if (listed === 0) return "No chats on this phone yet.";
  if (membership.kind === "listed" && !membership.complete)
    return "Checking this group's chats…";
  switch (view.kind) {
    case "all":
      return "No chats on this phone yet.";
    case "local":
      return "No chats are in this filter yet. Edit it to add chats.";
    case "paid":
      return "No chats on this phone are shared with this group.";
  }
}

/** The name the group switcher shows for a view. */
export function viewName(
  view: r<GroupView>,
  filters: readonly r<{ id: string; name: string }>[] | null,
  groups: readonly r<{ groupId: string; name: string }>[],
): string {
  switch (view.kind) {
    case "all":
      return "All Chats";
    case "local":
      return (
        filters?.find(
          (filter: r<{ id: string }>) => filter.id === view.filterId,
        )?.name ?? "Local filter"
      );
    case "paid":
      return (
        groups.find(
          (group: r<{ groupId: string }>) => group.groupId === view.groupId,
        )?.name ?? "Paid group"
      );
  }
}
