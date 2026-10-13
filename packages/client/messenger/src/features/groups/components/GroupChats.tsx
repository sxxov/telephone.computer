import type { ReactElement } from "react";
import type { ChatList as ChatListState } from "../../chats/api";
import { ChatList } from "../../chats/components/ChatList";
import type { ChatListRow } from "../../chats/merge";
import { usePaidAccount, useSelection, type ReadyAccount } from "../api";
import { useFilterMembers } from "../hooks/useLocalFilters";
import {
  emptyText,
  localMembership,
  paidMembership,
  visibleRows,
  type GroupView,
  type Membership,
} from "../view";
import { accountText } from "../text";

type GroupChatsProps = {
  view: GroupView;
  chats: ChatListState;
  header: ReactElement;
  onOpen: (row: r<ChatListRow>) => void;
};

function Listed(props: r<GroupChatsProps & { membership: Membership }>) {
  const { chats } = props;
  return (
    <ChatList
      rows={visibleRows(chats.rows, props.membership)}
      now={Date.now()}
      hasMore={chats.hasMore}
      loadingMore={chats.loadingMore}
      empty={
        chats.pending
          ? "Reading chats…"
          : emptyText(props.view, props.membership, chats.rows.length)
      }
      header={props.header}
      disabled={false}
      onOpen={props.onOpen}
      onLoadMore={chats.loadMore}
    />
  );
}

function LocalChats(props: r<GroupChatsProps & { filterId: string }>) {
  const members = useFilterMembers(props.filterId);
  return (
    <Listed
      {...props}
      membership={localMembership(members.keys, members.failed)}
    />
  );
}

function SelectedChats(
  props: r<GroupChatsProps & { account: ReadyAccount; groupId: string }>,
) {
  const selection = useSelection(props.account, props.groupId);
  return (
    <Listed
      {...props}
      membership={paidMembership(selection.read, selection.failed)}
    />
  );
}

function PaidChats(props: r<GroupChatsProps & { groupId: string }>) {
  const paid = usePaidAccount();
  if (paid.kind === "ready")
    return <SelectedChats {...props} account={paid.account} />;
  return (
    <Listed
      {...props}
      membership={{ kind: "unavailable", reason: accountText(paid.kind) }}
    />
  );
}

/** The chats on this phone that the chosen group holds. */
export function GroupChats(props: r<GroupChatsProps>) {
  switch (props.view.kind) {
    case "all":
      return <Listed {...props} membership={{ kind: "every" }} />;
    case "local":
      return <LocalChats {...props} filterId={props.view.filterId} />;
    case "paid":
      return <PaidChats {...props} groupId={props.view.groupId} />;
  }
}
