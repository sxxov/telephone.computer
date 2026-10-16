import type { GroupItem } from "../groups/requests";
import type { GroupView } from "../groups/view";

/** One tab of the carousel (the shape the TabCarousel takes). */
export type ChatTab = {
  key: string;
  label: string;
  /** Unread messages in the tab; none shows no badge. */
  count?: number;
};

const ALL_KEY = "all";
const GROUP_PREFIX = "group:";

/** The carousel's key for a view; a group's key can never read as All. */
export function tabKey(view: r<GroupView>): string {
  return view.kind === "all" ? ALL_KEY : `${GROUP_PREFIX}${view.groupId}`;
}

/** The view a tab stands for; a key that names nothing known is All Chats. */
export function viewOfTab(key: string): GroupView {
  return key.startsWith(GROUP_PREFIX)
    ? { kind: "paid", groupId: key.slice(GROUP_PREFIX.length) }
    : { kind: "all" };
}

/**
 * The carousel's tabs: All, then each paid group (a Space in the UI) in the
 * order the server lists them. `unread` holds each group's count by group id;
 * a group whose chats are not all known yet shows no badge.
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
