import type { ChatListRow } from "../chats/merge";
import type { GroupItem } from "./requests";
import type { SelectionRead } from "./selection";

/** The chats the list shows: All Chats, or the chats of one paid group. */
export type GroupView = { kind: "all" } | { kind: "paid"; groupId: string };

/** Which chats a view holds, as far as it is known. */
export type Membership =
  /** All Chats, or a paid group with Select All. */
  | { kind: "every" }
  /** A paid group's listed chat keys; `complete` once every page was read. */
  | { kind: "listed"; keys: ReadonlySet<string>; complete: boolean }
  | { kind: "pending" }
  | { kind: "unavailable"; reason: string };

export function paidMembership(
  read: r<SelectionRead>,
  failed: boolean,
): Membership {
  if (failed)
    return {
      kind: "unavailable",
      reason: "Could not read this Space's chats. Try again.",
    };
  switch (read.kind) {
    case "loading":
    case "changed":
      return { kind: "pending" };
    case "not_authorized":
      return {
        kind: "unavailable",
        reason: "You no longer have access to this Space.",
      };
    case "ready":
      return read.selection.mode === "all"
        ? { kind: "every" }
        : {
            kind: "listed",
            keys: read.selection.keys,
            complete: read.selection.complete,
          };
  }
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
        membership.keys.has(row.chatKey),
      );
    case "pending":
    case "unavailable":
      return [];
  }
}

/**
 * The unread messages in the loaded chats of a view, or null while its chats
 * are not all known: a half-read group would show a count that then grows.
 * Chats not yet read from the phone are not counted.
 */
export function unreadIn(
  rows: readonly r<ChatListRow>[],
  membership: r<Membership>,
): number | null {
  if (membership.kind === "pending" || membership.kind === "unavailable")
    return null;
  if (membership.kind === "listed" && !membership.complete) return null;
  return visibleRows(rows, membership).reduce(
    (sum: number, row: r<ChatListRow>) => sum + row.summary.unreadCount,
    0,
  );
}

/** What an empty view says, so an unread view never looks empty. */
export function emptyText(
  view: r<GroupView>,
  membership: r<Membership>,
  listed: number,
): string {
  if (membership.kind === "pending") return "Checking this Space's chats…";
  if (membership.kind === "unavailable") return membership.reason;
  if (listed === 0) return "No chats on this phone yet.";
  if (membership.kind === "listed" && !membership.complete)
    return "Checking this Space's chats…";
  return view.kind === "all"
    ? "No chats on this phone yet."
    : "No chats on this phone are shared with this Space.";
}

/** Paid groups take a tab while they are active or still being set up. */
export function isUsableGroup(group: r<GroupItem>): boolean {
  return group.status === "active" || group.status === "provisioning";
}
