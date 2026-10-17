import { useEffect, useState } from "react";
import { MEMBERS_SHOWN } from "../../../limits";
import type { ConversationTarget } from "../../conversation/api";
import { profilesBySender } from "../../conversation/senders";
import { useChatMembers } from "../api";
import { memberRows, memberTotal } from "../members";
import { MembersGroup } from "./MembersGroup";

/**
 * A group's members: the first few until "View all" lists every one, a native
 * page at a time. A direct chat, and a group whose members have not been
 * read, show nothing.
 */
export function MembersSection(props: r<{ target: ConversationTarget }>) {
  const [all, setAll] = useState(false);
  const { members, profiles } = useChatMembers(props.target);
  const { hasNextPage, isFetching, fetchNextPage } = members;
  // Once the person asked for everyone, the pages are read one after another.
  useEffect(() => {
    if (all && hasNextPage && !isFetching) void fetchNextPage();
  }, [all, hasNextPage, isFetching, fetchNextPage]);
  const pages = members.data?.pages ?? [];
  const rows = memberRows(pages, profilesBySender(profiles));
  const total = memberTotal(members.data?.pages);
  if (props.target.group !== true || total === null || total === 0) return null;
  return (
    <MembersGroup
      rows={all ? rows : rows.slice(0, MEMBERS_SHOWN)}
      total={total}
      canViewAll={!all && total > MEMBERS_SHOWN}
      loadingMore={all && hasNextPage}
      onViewAll={() => setAll(true)}
    />
  );
}
