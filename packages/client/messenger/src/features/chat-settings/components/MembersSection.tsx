import { useState } from "react";
import { MEMBERS_SHOWN } from "../../../limits";
import type { ConversationTarget } from "../../conversation/api";
import { profilesBySender } from "../../conversation/senders";
import { useChatMembers } from "../api";
import { memberRows, memberTotal } from "../members";
import { moreOf } from "../paging";
import { MembersView } from "./MembersView";

/**
 * A group's members: the first few until "View all" opens the list, which is
 * then read a native page at a time as it scrolls. A direct chat, and a group
 * whose members have not been read, show nothing.
 */
export function MembersSection(props: r<{ target: ConversationTarget }>) {
  const [all, setAll] = useState(false);
  const { members, profiles } = useChatMembers(props.target);
  const pages = members.data?.pages ?? [];
  const rows = memberRows(pages, profilesBySender(profiles));
  const total = memberTotal(members.data?.pages);
  if (props.target.group !== true || total === null || total === 0) return null;
  return (
    <MembersView
      rows={all ? rows : rows.slice(0, MEMBERS_SHOWN)}
      total={total}
      canViewAll={!all && total > MEMBERS_SHOWN}
      more={all ? moreOf(members) : null}
      onViewAll={() => setAll(true)}
    />
  );
}
