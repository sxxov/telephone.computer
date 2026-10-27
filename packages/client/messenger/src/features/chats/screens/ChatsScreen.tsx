import { useLocalSearchParams, useRouter } from "expo-router";
import { useState, type ReactElement } from "react";
import { useDraftWriteFailed } from "../../../db/stores";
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
import { useChatList, useChatTabs, useStartChatRead } from "../api";
import { ChatsNotices } from "../components/ChatsNotices";
import { ChatsPage, type ChatsAccount } from "../components/ChatsPage";
import { GroupUnread } from "../components/GroupUnread";
import { nameOfEmail } from "../identity";
import type { ChatListRow } from "../merge";
import { tabKey, viewOfTab } from "../tabs";
import { useVisibleChats } from "../visible";

/** The signed-in person, for the avatar that opens Settings; null while signed out. */
function useIdentity(): ChatsAccount | null {
  const account = useAccount();
  return account.data?.kind === "signed_in"
    ? { name: account.data.name ?? nameOfEmail(account.data.email) }
    : null;
}

/** What the connections say above the chats, when it is worth saying; "" otherwise. */
function statusLine(connections: string, moreAccounts: boolean): string {
  return [
    connections === CONNECTIONS_READY ? "" : connections,
    moreAccounts ? "More accounts in Connections" : "",
  ]
    .filter((line: string) => line !== "")
    .join(" · ");
}

export type ChatsScreenProps = {
  /** What a Space says above its chats about its history (the route draws it from the sync feature). */
  spaceNotice: (groupId: string) => ReactElement;
};

/** Every chat on this phone: All, then the paid groups (Spaces), each pill showing its own chats. */
export function ChatsScreen(props: r<ChatsScreenProps>) {
  const router = useRouter();
  // A link to `/search` lands here with the search param: search starts as the screen appears.
  const params = useLocalSearchParams<{ search?: string | string[] }>();
  const search = useChatsSearch(opensSearch(params.search));
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const startRead = useStartChatRead(linked.accounts);
  const view = useGroupView();
  const paid = usePaidAccount();
  const groups = useUsableGroups(paid);
  const identity = useIdentity();
  const draftsFailed = useDraftWriteFailed();
  // What a source holds back or asks of an account (M12): rate limits, bans, a quiet source.
  const accountNoticeList = useAccountNoticeList(linked.accounts);
  // Photos are read once the list is still.
  const [scrolling, setScrolling] = useState(false);
  useExistingView(view, groups);
  const { tabs, onCount } = useChatTabs(chats.rows, groups.items);
  const visible = useVisibleChats(view, chats.rows);
  const moreAccounts = linked.more.length > 0;
  const unlinked =
    linked.accounts.length === 0 && linked.status !== CONNECTIONS_OPENING;
  const openLinking = () => router.push("/onboarding/link-apps");
  return (
    <MediaReadsOpen.Provider value={!scrolling}>
      {paid.kind === "ready" &&
        groups.items.map((group) => (
          <GroupUnread
            key={group.groupId}
            account={paid.account}
            groupId={group.groupId}
            rows={chats.rows}
            onCount={onCount}
          />
        ))}
      <ChatsPage
        account={identity}
        spaces={tabs}
        selected={tabKey(view)}
        onSelect={(key: string) => chooseGroupView(viewOfTab(key))}
        onNewSpace={() => router.push("/groups/new")}
        onSettings={() => router.push("/settings")}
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
              onLink={openLinking}
            />
          </>
        }
        rows={visible.rows}
        now={Date.now()}
        list={{
          reading: chats.reading,
          hasMore: chats.hasMore,
          loadingMore: chats.loadingMore,
          empty: emptyText(view, visible.membership, chats.rows.length),
          onRetry: chats.retry,
          onLoadMore: chats.loadMore,
        }}
        {...(unlinked ? { onLink: openLinking } : {})}
        onOpen={(row: r<ChatListRow>) => {
          startRead(row);
          router.push({
            pathname: "/chats/[chatKey]",
            params: { chatKey: row.chatKey, network: row.summary.network },
          });
        }}
        onScrollingChange={setScrolling}
      />
    </MediaReadsOpen.Provider>
  );
}
