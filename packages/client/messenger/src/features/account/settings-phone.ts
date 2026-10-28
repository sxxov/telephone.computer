import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Platform } from "react-native";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { bytesText } from "../../lib/format";
import { networkLabel } from "../../lib/network";
import { openSystemSettings } from "../../lib/platform/settings";
import { accountNotice, distinctNotices } from "../connections/account-status";
import { useAccountStatuses } from "../connections/account-status-api";
import { accountDetail } from "../connections/account-profile";
import { useAccountProfiles } from "../connections/account-profile-api";
import { useUnlinkAccount, type LinkedAccounts } from "../connections/api";
import { unlinkText } from "../connections/unlink-text";
import { useNotificationSettings, useSetPreviews } from "../push/api";
import { syncedConnections } from "../sync/status";
import { useClearMediaCache, useMediaCacheSize, useMutedChats } from "./api";
import { clearedText } from "./cache";
import type {
  ChatAppsViewProps,
  LinkedAppView,
} from "./components/settings/ChatAppsGroup";
import type { NotificationsViewProps } from "./components/settings/NotificationsGroup";
import { askFirst } from "./ask";
import { unlinkQuestion } from "./components/settings/questions";
import type { StorageViewProps } from "./components/settings/StorageGroup";
import { systemRow } from "./components/settings/system-notifications";
import { useSystemNotifications } from "./components/settings/useSystemNotifications";
import { linkedCaption, previewCaption } from "./settings-text";
import { mutedText } from "./storage";

/** The route of the first-run step that links chat apps. */
const LINK_APPS_ROUTE = "/onboarding/link-apps";

const nameOf = (account: r<LinkedLocalAccount>): string =>
  networkLabel(account.connection.network);

/** The apps linked on this phone, unlinked behind a confirmation, as the chat apps group reads them. */
export function useChatAppsView(linked: r<LinkedAccounts>): ChatAppsViewProps {
  const router = useRouter();
  const unlink = useUnlinkAccount();
  const statuses = useAccountStatuses(linked.accounts);
  const profiles = useAccountProfiles(linked.accounts);
  const now = Date.now();
  const notices = linked.accounts.map(
    (account: r<LinkedLocalAccount>, index: number) =>
      accountNotice(account.connection.network, statuses[index], now),
  );
  const apps = linked.accounts.map(
    (account: r<LinkedLocalAccount>, index: number): LinkedAppView => ({
      key: `${account.connection.network}:${account.accountId}`,
      network: account.connection.network,
      name: nameOf(account),
      detail: accountDetail(account.connection.network, profiles[index]),
      detailPending: profiles[index] === undefined,
      notice: notices[index]?.tone ?? null,
      onAsk: () =>
        askFirst(unlinkQuestion(nameOf(account)), () => unlink.mutate(account)),
    }),
  );
  const lastName =
    unlink.variables === undefined ? "" : nameOf(unlink.variables);
  const status = unlinkText(lastName, unlink);
  // "No apps linked" is said only once the phone's accounts have answered; until then the footer holds its line (a space
  // that never breaks), so the words neither read wrong over the placeholder nor move what is under them (OWN-6).
  const caption =
    linked.inventory === "loading"
      ? "\u00A0"
      : linkedCaption(linked.accounts.length);
  // What each held-back account says comes first: it is what needs doing.
  const lines = [
    ...distinctNotices(notices).map(
      (notice: r<{ text: string }>) => notice.text,
    ),
    status === "" ? caption : `${status} ${caption}`,
  ];
  return {
    read: {
      items: apps,
      // The phone's accounts are still being opened: the group draws its placeholder row, not an empty group that fills in.
      state: linked.inventory === "loading" ? "pending" : "ready",
      failed: false,
      hasMore: linked.more.length > 0,
      loadingMore: linked.loadingMore,
      loadMore: () => {
        for (const more of linked.more) more.load();
      },
      retry: () => undefined,
    },
    caption: lines.join("\n\n"),
    onLink: () => router.push(LINK_APPS_ROUTE),
    unlinking: unlink.isPending,
  };
}

/**
 * This phone's notification setting. Android keeps the preview switch; iOS
 * shows what the system allows and opens the system's settings, where the
 * person turns it on or off. The chats the sources muted are counted on both.
 */
export function useNotificationsView(
  linked: r<LinkedAccounts>,
): NotificationsViewProps {
  const settings = useNotificationSettings();
  const change = useSetPreviews();
  const system = useSystemNotifications();
  // Read as the hook runs (not once at load), so either platform's setting can be shown and tested.
  const android = Platform.OS === "android";
  const connections = useMemo(
    () => syncedConnections(linked.accounts),
    [linked.accounts],
  );
  const muted = useMutedChats(connections);
  const previews = settings.data?.previews;
  return {
    system: android
      ? null
      : {
          ...systemRow(system.status),
          asking: system.asking,
          onAsk: system.ask,
          onOpen: () => openSystemSettings(),
        },
    preview: android
      ? {
          value: previews,
          reading: settings.isPending,
          saving: change.isPending,
          onChange: (value: boolean) => change.mutate(value),
        }
      : null,
    caption: android
      ? previewCaption({
          failed: settings.isError || change.isError,
          previews,
        })
      : "",
    // The row is there from the first frame whenever there are connectors, its value the kit's pending slot until the
    // count is read: the groups under it do not move down for it (OWN-6).
    muted:
      connections.length === 0 || muted === undefined ? null : mutedText(muted),
    mutedPending: connections.length > 0 && muted === undefined,
  };
}

/** The media cache of the linked apps, and the way to clear it. */
export function useStorageView(linked: r<LinkedAccounts>): StorageViewProps {
  const connections = useMemo(
    () => syncedConnections(linked.accounts),
    [linked.accounts],
  );
  const clear = useClearMediaCache();
  const size = useMediaCacheSize(connections);
  return {
    size:
      size === undefined
        ? ""
        : `${bytesText(size.bytes)}${size.failed.length > 0 ? "+" : ""}`,
    result: clear.isError
      ? "Could not clear the cache. Try again."
      : clearedText(clear.data),
    disabled: clear.isPending || connections.length === 0,
    onClear: () => clear.mutate(connections),
  };
}
