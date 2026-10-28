import type { GroupItem } from "../groups/requests";
import type { GroupView } from "../groups/view";

/** One view of the chats as a filter pill: All, or a Space. */
export type ChatTab = {
  key: string;
  label: string;
  /** Unread messages in the view; none shows no count; `"pending"` is the count of a list not read yet (the kit's one-figure slot). */
  count?: number | "pending";
};

const ALL_KEY = "all";
const GROUP_PREFIX = "group:";

/** The pill's key for a view; a group's key can never read as All. */
export function tabKey(view: r<GroupView>): string {
  return view.kind === "all" ? ALL_KEY : `${GROUP_PREFIX}${view.groupId}`;
}

/** The view a pill stands for; a key that names nothing known is All Chats. */
export function viewOfTab(key: string): GroupView {
  return key.startsWith(GROUP_PREFIX)
    ? { kind: "paid", groupId: key.slice(GROUP_PREFIX.length) }
    : { kind: "all" };
}

/**
 * The views as pills: All, then each paid group (a Space in the UI) in the
 * order the server lists them. `unread` holds each group's count by group id;
 * a group whose chats are not all known yet shows no count.
 */
export function chatTabs(
  allUnread: number,
  groups: readonly r<GroupItem>[],
  unread: r<Record<string, number | null | undefined>>,
): ChatTab[] {
  return [
    { key: ALL_KEY, label: "All", count: allUnread },
    ...groups.map((group: r<GroupItem>) => {
      const count = unread[group.groupId];
      return {
        key: tabKey({ kind: "paid", groupId: group.groupId }),
        label: group.name,
        ...(count === null || count === undefined ? {} : { count }),
      };
    }),
  ];
}

/**
 * Whether the Space pills and New Space are drawn: the Spaces are known and every Space pill has the count it will
 * keep, held from the last run or read, or the counts are final (a Space whose count never comes shows none). With no
 * record the pills wait for their counts and arrive once, together with New Space at its one final place, instead of
 * arriving without counts and widening later (C146, T13).
 */
export function spacesDrawn(
  input: r<{ known: boolean; settled: boolean; tabs: readonly ChatTab[] }>,
): boolean {
  if (!input.known) return false;
  return (
    input.settled ||
    input.tabs.every(
      (tab: r<ChatTab>) => tab.key === ALL_KEY || tab.count !== undefined,
    )
  );
}

/**
 * The tabs with the unread counts the phone last had until the chat list is read, so a pill is whole from the first frame
 * (C146). All is always on screen, so with no count kept (a first launch) its count is the kit's pending slot, one figure
 * wide, and the number replaces it in place: the pill is not drawn bare and then grown.
 */
export function withHeldCounts(
  tabs: readonly r<ChatTab>[],
  held: (key: string) => number | null,
  rowsRead: boolean,
): readonly ChatTab[] {
  if (rowsRead) return tabs;
  return tabs.map((tab: r<ChatTab>): ChatTab => {
    const count = held(tab.key);
    if (count !== null) return { ...tab, count };
    return tab.key === ALL_KEY ? { ...tab, count: "pending" } : tab;
  });
}
