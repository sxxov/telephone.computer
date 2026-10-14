import type { ReactElement } from "react";
import type { ChatList as ChatListState } from "../../chats/api";
import { ChatList } from "../../chats/components/ChatList";
import type { ChatListRow } from "../../chats/merge";
import { MediaReadsOpen, useScrollIdle } from "../../media/api";
import { ChatAvatar } from "../../media/components/LoadedMedia";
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

// A chat row's avatar is as tall as the row's two lines of text.
const AVATAR_SIZE = 44;

function avatarOf(row: r<ChatListRow>) {
  return (
    <ChatAvatar
      connection={row.account.connection}
      handle={row.summary.avatar}
      name={row.summary.title ?? row.summary.conversationId}
      size={AVATAR_SIZE}
    />
  );
}

/** The chats with their avatars, which read only while the list is still. */
function Listed(props: r<GroupChatsProps & { membership: Membership }>) {
  const { chats } = props;
  const scroll = useScrollIdle();
  return (
    <MediaReadsOpen.Provider value={scroll.idle}>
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
        avatar={avatarOf}
        scroll={scroll.handlers}
      />
    </MediaReadsOpen.Provider>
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
