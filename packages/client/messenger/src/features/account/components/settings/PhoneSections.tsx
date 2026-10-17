import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Linking } from "react-native";
import type { LinkedLocalAccount } from "../../../../connectors/runtime";
import { NETWORKS } from "../../../../ui/networks";
import { useTheme } from "../../../../ui/theme/useTheme";
import {
  accountNotice,
  distinctNotices,
} from "../../../connections/account-status";
import { useAccountStatuses } from "../../../connections/account-status-api";
import { accountDetail } from "../../../connections/account-profile";
import { useAccountProfiles } from "../../../connections/account-profile-api";
import {
  useUnlinkAccount,
  type LinkedAccounts,
} from "../../../connections/api";
import { unlinkText } from "../../../connections/unlink-text";
import { useConfirm } from "../../../groups/components/form/ConfirmHost";
import { useNotificationSettings, useSetPreviews } from "../../../push/api";
import { syncedConnections } from "../../../sync/status";
import {
  useClearMediaCache,
  useMediaCacheSize,
  useMutedChats,
} from "../../api";
import { clearedText, sizeText } from "../../cache";
import { mutedText } from "../../storage";
import { linkedCaption, previewCaption } from "../../settings-text";
import { ChatAppsGroup, type LinkedAppView } from "./ChatAppsGroup";
import { NotificationsGroup } from "./NotificationsGroup";
import { unlinkQuestion } from "./questions";
import { StorageGroup } from "./StorageGroup";
import { openSystemSettings, systemRow } from "./system-notifications";
import { useSystemNotifications } from "./useSystemNotifications";

/** The route of the first-run step that links chat apps. */
const LINK_APPS_ROUTE = "/onboarding/link-apps";

const nameOf = (account: r<LinkedLocalAccount>): string =>
  NETWORKS[account.connection.network].label;

/** The apps linked on this phone, unlinked behind a confirmation. */
export function ChatAppsSection(props: r<{ linked: LinkedAccounts }>) {
  const router = useRouter();
  const unlink = useUnlinkAccount();
  const ask = useConfirm();
  const { linked } = props;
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
      notice: notices[index]?.tone ?? null,
      onAsk: () =>
        ask(unlinkQuestion(nameOf(account), () => unlink.mutate(account))),
    }),
  );
  const lastName =
    unlink.variables === undefined ? "" : nameOf(unlink.variables);
  const status = unlinkText(lastName, unlink);
  const caption = linkedCaption(linked.accounts.length);
  // What each held-back account says comes first: it is what needs doing.
  const lines = [
    ...distinctNotices(notices).map(
      (notice: r<{ text: string }>) => notice.text,
    ),
    status === "" ? caption : `${status} ${caption}`,
  ];
  return (
    <ChatAppsGroup
      apps={apps}
      caption={lines.join("\n\n")}
      onLink={() => router.push(LINK_APPS_ROUTE)}
      more={
        linked.more.length === 0
          ? null
          : {
              loading: linked.loadingMore,
              onLoad: () => {
                for (const more of linked.more) more.load();
              },
            }
      }
      unlinking={unlink.isPending}
    />
  );
}

/**
 * This phone's notification setting. Android keeps the preview switch; iOS
 * shows what the system allows and opens the system's settings, where the
 * person turns it on or off. The chats the sources muted are counted on both.
 */
export function NotificationsSection(props: r<{ linked: LinkedAccounts }>) {
  const theme = useTheme();
  const settings = useNotificationSettings();
  const change = useSetPreviews();
  const system = useSystemNotifications();
  const android = theme.platform === "android";
  const connections = useMemo(
    () => syncedConnections(props.linked.accounts),
    [props.linked.accounts],
  );
  const muted = useMutedChats(connections);
  const previews = settings.data?.previews;
  return (
    <NotificationsGroup
      system={
        android
          ? null
          : {
              ...systemRow(system.status),
              asking: system.asking,
              onAsk: system.ask,
              onOpen: () =>
                openSystemSettings(Linking, (error: unknown) =>
                  Sentry.captureException(error),
                ),
            }
      }
      preview={
        android
          ? {
              value: previews,
              reading: settings.isPending,
              saving: change.isPending,
              onChange: (value: boolean) => change.mutate(value),
            }
          : null
      }
      caption={
        android
          ? previewCaption({
              failed: settings.isError || change.isError,
              previews,
            })
          : ""
      }
      muted={
        muted === undefined || connections.length === 0
          ? null
          : mutedText(muted)
      }
    />
  );
}

/** The media cache of the linked apps, and the way to clear it. */
export function StorageSection(props: r<{ linked: LinkedAccounts }>) {
  const connections = useMemo(
    () => syncedConnections(props.linked.accounts),
    [props.linked.accounts],
  );
  const clear = useClearMediaCache();
  const size = useMediaCacheSize(connections);
  return (
    <StorageGroup
      size={
        size === undefined
          ? ""
          : `${sizeText(size.bytes)}${size.failed.length > 0 ? "+" : ""}`
      }
      result={
        clear.isError
          ? "Could not clear the cache. Try again."
          : clearedText(clear.data)
      }
      disabled={clear.isPending || connections.length === 0}
      onClear={() => clear.mutate(connections)}
    />
  );
}
