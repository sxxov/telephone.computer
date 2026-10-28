import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState, type ReactElement } from "react";
import { useDraftWriteFailed } from "../../../db/stores";
import { useMinute } from "../../../ui";
import { useAccount } from "../../account/api";
import { useAccountNoticeList } from "../../connections/account-status-api";
import {
  CONNECTIONS_OPENING,
  CONNECTIONS_READY,
  useLinkedAccounts,
} from "../../connections/api";
import { usePaidAccount, useUsableGroups } from "../../groups/api";
import { emptyText } from "../../groups/view";
import { opensSearch } from "../../conversation/routes";
import { MediaReadsOpen } from "../../media/api";
import { useChatsSearch } from "../../search/use-chats-search";
import {
  chooseGroupView,
  useExistingView,
  useGroupView,
} from "../../groups/hooks/useGroupView";
import {
  useChatList,
  useChatTabs,
  useOpenAhead,
  useStartChatRead,
} from "../api";
import { useHeldTabs } from "../held-counts";
import {
  isHeld,
  listWaiting,
  useHeldRows,
  useRememberedRowCount,
  type ChatsRow,
} from "../held-rows";
import { useChatsWaiting } from "../waiting";
import { ChatsNotices } from "../components/ChatsNotices";
import { ChatsPage, type ChatsAccount } from "../components/ChatsPage";
import { GroupUnread } from "../components/GroupUnread";
import { nameOfEmail } from "../identity";
import type { ChatListRow } from "../merge";
import { spacesDrawn, tabKey, viewOfTab } from "../tabs";
import { useVisibleChats } from "../visible";

/** The same plate while the account is read: an empty avatar at its final size, then the person's own (a stable object, so the bar is not drawn again for it). */
const READING: ChatsAccount = { name: "" };

/**
 * The signed-in person, for the avatar that opens Settings; null once known to be signed out. While the account is
 * still read (a first launch with no kept copy of it) the avatar's plate is there empty, so the bar's button never
 * changes from a glyph to a plate (T13).
 */
function useIdentity(): ChatsAccount | null {
  const account = useAccount();
  if (account.data?.kind === "signed_in")
    return { name: account.data.name ?? nameOfEmail(account.data.email) };
  return account.data === undefined && account.isLoading ? READING : null;
}

/**
 * What the connections say above the chats, when it is worth saying; "" otherwise. Opening them is not said here: it
 * is a transient notice over the list (`useConnectionsNotice`), never a block that pushes the chats down and away.
 */
function statusLine(connections: string, moreAccounts: boolean): string {
  return [
    connections === CONNECTIONS_READY || connections === CONNECTIONS_OPENING
      ? ""
      : connections,
    moreAccounts ? "More accounts in Connections" : "",
  ]
    .filter((line: string) => line !== "")
    .join(" · ");
}

/** Opens a chat's conversation, its first paint reading from the tap and never holding the push (the push rule). */
function useOpenChat(
  accounts: Parameters<typeof useStartChatRead>[0],
): (row: r<ChatsRow>) => void {
  const router = useRouter();
  const startRead = useStartChatRead(accounts);
  // The same function until the accounts change, so the rows that hold it are not drawn again for it.
  return useCallback(
    (row: r<ChatsRow>) => {
      const held = isHeld(row);
      router.push({
        pathname: "/chats/[chatKey]",
        params: {
          chatKey: row.chatKey,
          network: held ? row.network : row.summary.network,
        },
      });
      // After the push is called, never before: the push starts on the touch-up whatever the reads are doing (C146). A row
      // kept from the last run has no connection to read through: the conversation reads its own page.
      if (!held) startRead(row);
    },
    [startRead, router],
  );
}

/** The page's own navigation, one function each between renders: the bar's pills and buttons are drawn again only for what changed. */
function useChatsRoutes() {
  const router = useRouter();
  return {
    select: useCallback((key: string) => chooseGroupView(viewOfTab(key)), []),
    newSpace: useCallback(() => router.push("/groups/new"), [router]),
    settings: useCallback(() => router.push("/settings"), [router]),
    link: useCallback(() => router.push("/onboarding/link-apps"), [router]),
  };
}

/** Counts each Space's unread chats for its pill; draws nothing. */
function GroupCounts(
  props: r<{
    paid: ReturnType<typeof usePaidAccount>;
    groups: ReturnType<typeof useUsableGroups>["items"];
    rows: readonly ChatListRow[];
    onCount: Parameters<typeof GroupUnread>[0]["onCount"];
  }>,
) {
  const { paid } = props;
  if (paid.kind !== "ready") return null;
  return props.groups.map((group) => (
    <GroupUnread
      key={group.groupId}
      account={paid.account}
      groupId={group.groupId}
      rows={props.rows}
      onCount={props.onCount}
    />
  ));
}

/**
 * The rows the list draws and what it reads more of (C146): the phone's own once read, else the first screen the last run kept
 * (its first frame is real rows and the read replaces them in place), else placeholders at the count the list last had.
 */
function useShownChats(
  input: r<{
    view: Parameters<typeof useHeldRows>[0]["view"];
    chats: ReturnType<typeof useChatList>;
    visible: ReturnType<typeof useVisibleChats>;
    waiting: ReturnType<typeof useChatsWaiting>;
    linked: ReturnType<typeof useLinkedAccounts>;
  }>,
) {
  const { chats, visible, waiting } = input;
  const reading = {
    reading: chats.reading,
    settling: waiting.settling,
    hasMore: chats.hasMore,
    loadingMore: chats.loadingMore,
  };
  const shown = useHeldRows({
    view: input.view,
    rows: visible.rows,
    waiting: listWaiting(reading, visible.rows.length),
    trusted:
      input.linked.status === CONNECTIONS_READY && chats.failed.length === 0,
  });
  // The count is the All list's: a Space shows fewer chats and must not shorten the placeholders of the next launch.
  const skeletonRows = useRememberedRowCount(
    input.view.kind === "all" &&
      chats.reading !== "overdue" &&
      !listWaiting(reading, 0),
    visible.rows.length,
  );
  return {
    rows: shown.rows,
    list: {
      // Held rows are a picture of the last run: the first screen they fill is no reason to read more pages.
      hasMore: chats.hasMore && !shown.held,
      loadingMore: chats.loadingMore && !shown.held,
      ...(skeletonRows === undefined ? {} : { skeletonRows }),
    },
  };
}

export type ChatsScreenProps = {
  /** What a Space says above its chats about its history (the route draws it from the sync feature). */
  spaceNotice: (groupId: string) => ReactElement;
};

/** Every chat on this phone: All, then the paid groups (Spaces), each pill showing its own chats. */
export function ChatsScreen(props: r<ChatsScreenProps>) {
  const routes = useChatsRoutes();
  // A link to `/search` lands here with the search param: search starts as the screen appears.
  const params = useLocalSearchParams<{ search?: string | string[] }>();
  const search = useChatsSearch(opensSearch(params.search));
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const open = useOpenChat(linked.accounts);
  const view = useGroupView();
  const paid = usePaidAccount();
  const groups = useUsableGroups(paid);
  const identity = useIdentity();
  const minute = useMinute();
  const draftsFailed = useDraftWriteFailed();
  // What a source holds back or asks of an account (M12): rate limits, bans, a quiet source.
  const accountNoticeList = useAccountNoticeList(linked.accounts);
  // Photos are read once the list is still.
  const [scrolling, setScrolling] = useState(false);
  useExistingView(view, groups);
  const rowsRead = chats.reading !== "reading";
  const pills = useChatTabs(chats.rows, groups.items, rowsRead);
  // The counts of the last run draw until the chat list is read, so no pill grows when its count lands.
  const tabs = useHeldTabs(pills.tabs, rowsRead);
  const visible = useVisibleChats(view, chats.rows);
  // The top chats' first paint is read while Chats is still, so a tap after a cold start opens on its messages (C146).
  useOpenAhead(linked.accounts, visible.rows);
  const moreAccounts = linked.more.length > 0;
  const waiting = useChatsWaiting(linked.status, visible.membership);
  const unlinked = linked.accounts.length === 0 && !waiting.connecting;
  const shown = useShownChats({ view, chats, visible, waiting, linked });
  return (
    <MediaReadsOpen.Provider value={!scrolling}>
      <GroupCounts
        paid={paid}
        groups={groups.items}
        rows={chats.rows}
        onCount={pills.onCount}
      />
      <ChatsPage
        account={identity}
        spaces={tabs}
        // The Spaces come from the last-known cache at once (with their held counts), or when the list is read.
        spacesKnown={spacesDrawn({
          known: groups.settled || groups.items.length > 0,
          settled: pills.settled,
          tabs,
        })}
        selected={tabKey(view)}
        onSelect={routes.select}
        onNewSpace={routes.newSpace}
        onSettings={routes.settings}
        // The design gives Compose no target; it starts search, where a chat to write in is found.
        onCompose={search.focus}
        search={search.field}
        results={search.results}
        notices={
          <>
            {view.kind === "paid" ? props.spaceNotice(view.groupId) : null}
            <ChatsNotices
              accountNotices={accountNoticeList}
              draftsFailed={draftsFailed}
              status={statusLine(linked.status, moreAccounts)}
              failed={chats.failed}
              onRetry={chats.retry}
              offerLink={moreAccounts}
              onLink={routes.link}
            />
          </>
        }
        rows={shown.rows}
        now={minute}
        list={{
          reading: chats.reading,
          settling: waiting.settling,
          ...shown.list,
          empty: emptyText(view, visible.membership, chats.rows.length),
          onRetry: chats.retry,
          onLoadMore: chats.loadMore,
        }}
        {...(unlinked ? { onLink: routes.link } : {})}
        onOpen={open}
        onScrollingChange={setScrolling}
      />
    </MediaReadsOpen.Provider>
  );
}
