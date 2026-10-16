import { useEffect, useSyncExternalStore } from "react";
import type { GroupItem } from "../requests";
import type { GroupView } from "../view";

// The tab the chat list shows. It is view state only: the paid groups
// themselves live on the server.
let current: r<GroupView> = { kind: "all" };
const listeners = new Set<() => void>();

export function chooseGroupView(view: r<GroupView>): void {
  current = view;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The tab the chat list shows: All Chats until a paid group is chosen. */
export function useGroupView(): r<GroupView> {
  return useSyncExternalStore(subscribe, () => current);
}

/**
 * A chosen group that is gone (left, deleted, paused, or the account signed
 * out) falls back to All Chats, once the list of groups is known to be
 * complete; while it is unknown the choice is kept.
 */
export function useExistingView(
  view: r<GroupView>,
  groups: r<{ items: readonly GroupItem[]; settled: boolean }>,
): void {
  const missing =
    view.kind === "paid" &&
    groups.settled &&
    !groups.items.some((item: r<GroupItem>) => item.groupId === view.groupId);
  useEffect(() => {
    if (missing) chooseGroupView({ kind: "all" });
  }, [missing]);
}
