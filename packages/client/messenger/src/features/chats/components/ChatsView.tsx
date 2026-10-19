import type { ReactElement } from "react";
import { useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../../ui/theme/useTheme";
import { usePaidAccount, useSelection } from "../../groups/api";
import { accountText } from "../../groups/text";
import {
  emptyText,
  paidMembership,
  visibleRows,
  type GroupView,
  type Membership,
} from "../../groups/view";
import { MediaReadsOpen, useScrollIdle } from "../../media/api";
import type { ChatList as ChatListState } from "../api";
import type { ChatListRow } from "../merge";
import { tabKey } from "../tabs";
import type { LargeTitleList } from "../../../ui/shell/LargeTitle";
import { ChatList } from "./ChatList";
import { RowAvatar } from "./RowAvatar";

type ChatsViewProps = {
  view: GroupView;
  chats: ChatListState;
  /** Above the first row. */
  header: ReactElement;
  /** Android: the large title over the list (null on iOS). */
  title: LargeTitleList | null;
  onOpen: (row: r<ChatListRow>) => void;
};

const EVERY: Membership = { kind: "every" };

function avatarOf(row: r<ChatListRow>) {
  return <RowAvatar row={row} />;
}

/**
 * The chats of the chosen tab: every chat on this phone, or those assigned to
 * one paid group. One component serves every tab, so switching keeps the list
 * (and its header) mounted; a group's chats are known once its selection is
 * read.
 */
export function ChatsView(props: r<ChatsViewProps>) {
  const { chats, view } = props;
  const paid = usePaidAccount();
  const paidView = view.kind === "paid" ? view : null;
  const selection = useSelection(
    paidView !== null && paid.kind === "ready" ? paid.account : null,
    paidView?.groupId ?? null,
  );
  const membership = useMemo((): Membership => {
    if (paidView === null) return EVERY;
    if (paid.kind !== "ready")
      return { kind: "unavailable", reason: accountText(paid.kind) };
    return paidMembership(selection.read, selection.failed);
  }, [paidView?.groupId, paid.kind, selection.read, selection.failed]);
  const scroll = useScrollIdle();
  const insets = useSafeAreaInsets();
  // iOS keeps the last row clear of the home indicator itself (the list's
  // automatic content inset); Android draws edge to edge and needs the gap.
  const bottomInset = useTheme().platform === "ios" ? 0 : insets.bottom;
  const rows = useMemo(
    () => visibleRows(chats.rows, membership),
    [chats.rows, membership],
  );
  return (
    <MediaReadsOpen.Provider value={scroll.idle}>
      <ChatList
        rows={rows}
        now={Date.now()}
        hasMore={chats.hasMore}
        loadingMore={chats.loadingMore}
        empty={emptyText(view, membership, chats.rows.length)}
        reading={chats.reading}
        onRetry={chats.retry}
        viewKey={tabKey(view)}
        header={props.header}
        disabled={false}
        onOpen={props.onOpen}
        onLoadMore={chats.loadMore}
        avatar={avatarOf}
        bottomInset={bottomInset}
        scroll={scroll.handlers}
        largeTitle={props.title}
      />
    </MediaReadsOpen.Provider>
  );
}
