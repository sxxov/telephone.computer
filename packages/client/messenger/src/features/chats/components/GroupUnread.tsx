import { memo, useEffect, useMemo } from "react";
import { useSelection, type ReadyAccount } from "../../groups/api";
import { paidMembership, unreadIn } from "../../groups/view";
import type { ChatListRow } from "../merge";

type GroupUnreadProps = {
  account: ReadyAccount;
  groupId: string;
  rows: readonly ChatListRow[];
  /** The group's unread count, or null while its chats are not all known. */
  onCount: (groupId: string, count: number | null) => void;
};

/**
 * Counts the unread messages in one paid group's chats for its tab. It draws
 * nothing: it reads the group's chat selection (the cache the group's own list
 * uses) and reports the count upward, so every tab can show a badge, not only
 * the chosen one.
 */
function GroupUnreadCount(props: r<GroupUnreadProps>) {
  const selection = useSelection(props.account, props.groupId);
  const membership = useMemo(
    () => paidMembership(selection.read, selection.failed),
    [selection.read, selection.failed],
  );
  const count = unreadIn(props.rows, membership);
  const { groupId, onCount } = props;
  useEffect(() => {
    onCount(groupId, count);
  }, [groupId, count, onCount]);
  return null;
}

export const GroupUnread = memo(GroupUnreadCount);
