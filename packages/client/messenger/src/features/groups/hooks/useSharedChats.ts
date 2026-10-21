import { useMemo, useState } from "react";
import type { ChatListRow } from "../../chats/merge";
import { windowOf } from "../../../ui/form/paging";
import { useChangeSelection, useSelection, type ReadyAccount } from "../api";
import { chatsByName } from "../chooser";
import { chatsCaption, emptyText } from "../components/space/chats-text";
import type { GroupItem } from "../requests";
import {
  chatsToRegister,
  isSelected,
  selectAll,
  stopFutureChats,
  toggleChat,
  type SelectionChange,
} from "../selection";
import { changeText, errorText } from "../text";
import { useEveryChat } from "./useEveryChat";

/**
 * The chats a Space shares and how they change: the chats on this phone that
 * fit the search, a window of them read on a page at a time, the Space's
 * selection, and the change that adding, removing or Select All asks for
 * (owners and admins only).
 */
export function useSharedChats(
  account: ReadyAccount,
  group: r<GroupItem>,
  query: string,
) {
  const { chats } = useEveryChat();
  const selection = useSelection(account, group.groupId);
  const change = useChangeSelection(account, group.groupId);
  const [pages, setPages] = useState(1);
  const ready =
    selection.read.kind === "ready" ? selection.read.selection : null;
  const sorted = useMemo(
    () => chatsByName(chats.rows, query),
    [chats.rows, query],
  );
  const window = windowOf(sorted.length, pages);
  const rows = sorted.slice(0, window.shown);
  // The server learns the chats a change names before the change; M3's sync
  // service registers synced chats as it finds them.
  const apply = (next: r<SelectionChange> | null) => {
    if (ready !== null && next !== null)
      change.mutate({
        change: next,
        chats: chatsToRegister(ready, next, chats.rows),
      });
  };
  return {
    caption: chatsCaption(selection.read, selection.failed),
    status: change.isError
      ? errorText(change.error)
      : change.data === undefined
        ? ""
        : changeText(change.data),
    all: ready?.mode === "all",
    locked: group.role === "member" || ready === null || change.isPending,
    onToggleAll: () => {
      if (ready !== null)
        apply(ready.mode === "all" ? stopFutureChats(ready) : selectAll(ready));
    },
    read: {
      items: rows,
      state: rows.length > 0 ? "ready" : chats.pending ? "pending" : "empty",
      failed: false,
      hasMore: window.more,
      loadingMore: false,
      loadMore: () => setPages((now: number) => now + 1),
      retry: () => undefined,
    } as const,
    isSelected: (chatKey: string) =>
      ready !== null && isSelected(ready, chatKey),
    onToggle: (row: r<ChatListRow>) => {
      if (ready !== null) apply(toggleChat(ready, row.chatKey));
    },
    empty: emptyText(false, query),
  };
}
