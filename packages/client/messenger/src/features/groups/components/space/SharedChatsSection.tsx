import type { ReadyAccount } from "../../api";
import { useSharedChats } from "../../hooks/useSharedChats";
import type { GroupItem } from "../../requests";
import { SharedChatsView } from "./SharedChatsView";

/** The chats a Space shares, from the app's data (`useSharedChats`). */
export function SharedChatsSection(
  props: r<{ account: ReadyAccount; group: GroupItem; query: string }>,
) {
  return (
    <SharedChatsView
      {...useSharedChats(props.account, props.group, props.query)}
      remember={`space.chats.${props.group.groupId}`}
    />
  );
}
