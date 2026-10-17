import { useMemo, useState } from "react";
import type { ChatListRow } from "../../../chats/merge";
import { useChangeSelection, useSelection, type ReadyAccount } from "../../api";
import { chatsByName } from "../../chooser";
import { useEveryChat } from "../../hooks/useEveryChat";
import type { GroupItem } from "../../requests";
import {
  chatsToRegister,
  isSelected,
  selectAll,
  stopFutureChats,
  toggleChat,
  type SelectionChange,
} from "../../selection";
import { changeText, errorText } from "../../text";
import { windowOf } from "../../../../ui/form/paging";
import { chatsCaption, emptyText } from "./chats-text";
import { SharedChatsView } from "./SharedChatsView";

/**
 * The chats a Space shares and how they change: the chats on this phone, the
 * Space's selection read page by page, and the change that adding, removing
 * or Select All asks for (owners and admins only).
 */
export function SharedChatsSection(
  props: r<{ account: ReadyAccount; group: GroupItem; query: string }>,
) {
  const { account, group, query } = props;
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
  // The server learns the chats a change names before the change; M3's sync
  // service registers synced chats as it finds them.
  const apply = (next: r<SelectionChange> | null) => {
    if (ready !== null && next !== null)
      change.mutate({
        change: next,
        chats: chatsToRegister(ready, next, chats.rows),
      });
  };
  return (
    <SharedChatsView
      caption={chatsCaption(selection.read, selection.failed)}
      status={
        change.isError
          ? errorText(change.error)
          : change.data === undefined
            ? ""
            : changeText(change.data)
      }
      all={ready?.mode === "all"}
      locked={group.role === "member" || ready === null || change.isPending}
      onToggleAll={() => {
        if (ready !== null)
          apply(
            ready.mode === "all" ? stopFutureChats(ready) : selectAll(ready),
          );
      }}
      rows={sorted.slice(0, window.shown)}
      isSelected={(chatKey: string) =>
        ready !== null && isSelected(ready, chatKey)
      }
      onToggle={(row: r<ChatListRow>) => {
        if (ready !== null) apply(toggleChat(ready, row.chatKey));
      }}
      empty={emptyText(chats.pending, query)}
      more={window.more ? () => setPages((now: number) => now + 1) : null}
    />
  );
}
