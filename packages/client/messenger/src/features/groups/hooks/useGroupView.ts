import { useSyncExternalStore } from "react";
import type { GroupView } from "../view";

// The group the chat list shows. It is view state only: the groups
// themselves live in the local database and on the server.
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

/** The group the chat list shows; All Chats until another is chosen. */
export function useGroupView(): r<GroupView> {
  return useSyncExternalStore(subscribe, () => current);
}
