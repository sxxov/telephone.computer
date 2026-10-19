import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactElement } from "react";
import { Platform } from "react-native";
import { useDraftWriteFailed } from "../../../db/stores";
import { useAccount } from "../../account/api";
import { useAccountNoticeList } from "../../connections/account-status-api";
import {
  CONNECTIONS_OPENING,
  CONNECTIONS_READY,
  useLinkedAccounts,
} from "../../connections/api";
import { usePaidAccount, useUsableGroups } from "../../groups/api";
import { opensSearch } from "../../conversation/routes";
import { SpaceHistoryNotice } from "../../sync/components/SpaceHistoryNotice";
import { useChatsSearch } from "../../search/use-chats-search";
import {
  chooseGroupView,
  useExistingView,
  useGroupView,
} from "../../groups/hooks/useGroupView";
import { useChatList, useChatTabs } from "../api";
import type { LargeTitleList } from "../../../ui/shell/LargeTitle";
import { ChatsLayoutAndroid } from "../components/android/ChatsLayoutAndroid";
import {
  ChatsLayout,
  type ChatsAccount,
  type ChatsLayoutProps,
} from "../components/ChatsLayout";
import { ChatsNotices } from "../components/ChatsNotices";
import { ChatsView } from "../components/ChatsView";
import { GroupUnread } from "../components/GroupUnread";
import { nameOfEmail } from "../identity";
import type { ChatListRow } from "../merge";
import { tabKey, viewOfTab } from "../tabs";

/** The signed-in person, for the avatar that opens Settings; null while signed out. */
function useIdentity(): ChatsAccount | null {
  const account = useAccount();
  return account.data?.kind === "signed_in"
    ? {
        name: account.data.name ?? nameOfEmail(account.data.email),
        seed: account.data.userId,
      }
    : null;
}

/** What the connections say under the Space tabs, when it is worth saying; "" otherwise. */
function statusLine(connections: string, moreAccounts: boolean): string {
  return [
    connections === CONNECTIONS_READY ? "" : connections,
    moreAccounts ? "More accounts in Connections" : "",
  ]
    .filter((line: string) => line !== "")
    .join(" · ");
}

/** Android draws its own page (DR-16): Google Messages' two tones, Compose's tab row and the M3 search bar. */
const Layout: (
  props: r<ChatsLayoutProps & { searchOnOpen: boolean }>,
) => ReactElement =
  Platform.OS === "android" ? ChatsLayoutAndroid : ChatsLayout;

/** Every chat on this phone: All, then the paid groups (Spaces), each tab showing its own chats. */
export function ChatsScreen() {
  const router = useRouter();
  // A link to `/search` lands here with the search param: the search bar opens as the screen appears.
  const params = useLocalSearchParams<{ search?: string | string[] }>();
  const searchOnOpen = opensSearch(params.search);
  const search = useChatsSearch(searchOnOpen);
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const view = useGroupView();
  const paid = usePaidAccount();
  const groups = useUsableGroups(paid);
  const identity = useIdentity();
  const draftsFailed = useDraftWriteFailed();
  // What a source holds back or asks of an account (M12): rate limits, bans, a quiet source.
  const accountNoticeList = useAccountNoticeList(linked.accounts);
  useExistingView(view, groups);
  const { tabs, onCount } = useChatTabs(chats.rows, groups.items);
  const moreAccounts = linked.more.length > 0;
  const status = statusLine(linked.status, moreAccounts);
  return (
    <>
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
      <Layout
        searchOnOpen={searchOnOpen}
        account={identity}
        tabs={tabs}
        selected={tabKey(view)}
        onSelect={(key: string) => chooseGroupView(viewOfTab(key))}
        onNewGroup={() => router.push("/groups/new")}
        onSettings={() => router.push("/settings")}
        // The design gives Compose no target; it opens the search bar, where a chat to write in is found.
        onCompose={search.focus}
        searchBar={search.bar}
        searching={search.searching}
        results={search.results}
        notices={
          <>
            {view.kind === "paid" && (
              <SpaceHistoryNotice key={view.groupId} groupId={view.groupId} />
            )}
            <ChatsNotices
              accountNotices={accountNoticeList}
              draftsFailed={draftsFailed}
              status={status}
              failed={chats.failed}
              onRetry={chats.retry}
              offerLink={
                moreAccounts ||
                (linked.accounts.length === 0 &&
                  linked.status !== CONNECTIONS_OPENING)
              }
              onLink={() => router.push("/onboarding/link-apps")}
            />
          </>
        }
        list={(header, title: r<LargeTitleList> | null) => (
          <ChatsView
            view={view}
            chats={chats}
            header={header}
            title={title}
            onOpen={(row: r<ChatListRow>) =>
              router.push({
                pathname: "/chats/[chatKey]",
                params: { chatKey: row.chatKey, network: row.summary.network },
              })
            }
          />
        )}
      />
    </>
  );
}
