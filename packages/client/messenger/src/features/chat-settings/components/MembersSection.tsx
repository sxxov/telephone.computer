import { useState } from "react";
import { MEMBERS_SHOWN } from "../../../limits";
import type { ConversationTarget } from "../../conversation/api";
import { profilesBySender } from "../../conversation/senders";
import { useAccountName } from "../../chats/account-name";
import { useChatMembers } from "../api";
import { memberRows, memberTotal } from "../members";
import { MembersView } from "./MembersView";

/**
 * A group's members: the first few until "View all" opens the list, which is
 * then read a page at a time as it scrolls. A direct chat, and a group whose
 * members have not been read, show nothing.
 */
export function MembersSection(props: r<{ target: ConversationTarget }>) {
  const [all, setAll] = useState(false);
  const { members, profiles } = useChatMembers(props.target);
  const selfName = useAccountName();
  const rows = memberRows(members.pages, profilesBySender(profiles));
  const total = memberTotal(members.pages);
  if (props.target.group !== true || total === null || total === 0) return null;
  return (
    <MembersView
      read={{
        items: all ? rows : rows.slice(0, MEMBERS_SHOWN),
        state: members.state,
        failed: members.failed,
        hasMore: all && members.hasMore,
        loadingMore: members.loadingMore,
        loadMore: members.loadMore,
        retry: members.retry,
      }}
      total={total}
      remember={`chat.members.${props.target.chatKey}`}
      connection={props.target.connection}
      selfName={selfName}
      canViewAll={!all && total > MEMBERS_SHOWN}
      onViewAll={() => setAll(true)}
    />
  );
}
