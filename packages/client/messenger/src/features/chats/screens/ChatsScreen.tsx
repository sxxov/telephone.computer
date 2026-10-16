import { useRouter } from "expo-router";
import { useDraftWriteFailed } from "../../../db/stores";
import { useAccount } from "../../account/api";
import { useAccountNoticeList } from "../../connections/account-status-api";
import {
  CONNECTIONS_OPENING,
  CONNECTIONS_READY,
  useLinkedAccounts,
} from "../../connections/api";
import { usePaidAccount, useUsableGroups } from "../../groups/api";
import {
  chooseGroupView,
  useExistingView,
  useGroupView,
} from "../../groups/hooks/useGroupView";
import { useChatList, useChatTabs } from "../api";
import { ChatsLayout, type ChatsAccount } from "../components/ChatsLayout";
import { ChatsNotices } from "../components/ChatsNotices";
import { ChatsView } from "../components/ChatsView";
import { GroupUnread } from "../components/GroupUnread";
import { nameOfEmail } from "../identity";
import type { ChatListRow } from "../merge";
import { tabKey, viewOfTab } from "../tabs";

/** Every chat on this phone: All, then the paid groups (Spaces), each tab showing its own chats. */
export function ChatsScreen() {
  const router = useRouter();
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const view = useGroupView();
  const paid = usePaidAccount();
  const groups = useUsableGroups(paid);
  const account = useAccount();
  const draftsFailed = useDraftWriteFailed();
  // What a source holds back or asks of an account (M12): rate limits, bans, a quiet source.
  const accountNoticeList = useAccountNoticeList(linked.accounts);
  useExistingView(view, groups);
  const { tabs, onCount } = useChatTabs(chats.rows, groups.items);
  const identity: ChatsAccount | null =
    account.data?.kind === "signed_in"
      ? {
          name: account.data.name ?? nameOfEmail(account.data.email),
          seed: account.data.userId,
        }
      : null;
  const moreAccounts = linked.more.length > 0;
  const status = [
    linked.status === CONNECTIONS_READY ? "" : linked.status,
    moreAccounts ? "More accounts in Connections" : "",
  ]
    .filter((line: string) => line !== "")
    .join(" · ");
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
      <ChatsLayout
        account={identity}
        tabs={tabs}
        selected={tabKey(view)}
        onSelect={(key: string) => chooseGroupView(viewOfTab(key))}
        onNewGroup={() => router.push("/groups/new")}
        onSettings={() => router.push("/settings")}
        // The design gives Compose no target; it opens search, where a chat to write in is found.
        onCompose={() => router.push("/search")}
        onSearch={() => router.push("/search")}
        notices={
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
        }
        list={(header) => (
          <ChatsView
            view={view}
            chats={chats}
            header={header}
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
