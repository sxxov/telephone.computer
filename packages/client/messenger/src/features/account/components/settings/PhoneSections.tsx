import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import type { LinkedLocalAccount } from "../../../../connectors/runtime";
import { NETWORKS } from "../../../../ui/networks";
import { useTheme } from "../../../../ui/theme/useTheme";
import {
  useUnlinkAccount,
  type LinkedAccounts,
} from "../../../connections/api";
import { unlinkText } from "../../../connections/unlink-text";
import { useNotificationSettings, useSetPreviews } from "../../../push/api";
import { syncedConnections } from "../../../sync/status";
import { useClearMediaCache } from "../../api";
import { clearedText } from "../../cache";
import { linkedCaption, previewCaption } from "../../settings-text";
import { ChatAppsGroup, type LinkedAppView } from "./ChatAppsGroup";
import { NotificationsGroup } from "./NotificationsGroup";
import { StorageGroup } from "./StorageGroup";

/** The route of the first-run step that links chat apps. */
const LINK_APPS_ROUTE = "/onboarding/link-apps";

const nameOf = (account: r<LinkedLocalAccount>): string =>
  NETWORKS[account.connection.network].label;

/** The apps linked on this phone, unlinked behind a confirmation. */
export function ChatAppsSection(props: r<{ linked: LinkedAccounts }>) {
  const router = useRouter();
  const unlink = useUnlinkAccount();
  const [asking, setAsking] = useState<r<LinkedLocalAccount> | null>(null);
  const { linked } = props;
  const apps = linked.accounts.map(
    (account: r<LinkedLocalAccount>): LinkedAppView => ({
      key: `${account.connection.network}:${account.accountId}`,
      network: account.connection.network,
      name: nameOf(account),
      onAsk: () => setAsking(account),
    }),
  );
  const lastName =
    unlink.variables === undefined ? "" : nameOf(unlink.variables);
  const status = unlinkText(lastName, unlink);
  const caption = linkedCaption(linked.accounts.length);
  return (
    <ChatAppsGroup
      apps={apps}
      caption={status === "" ? caption : `${status} ${caption}`}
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
      asking={asking === null ? null : nameOf(asking)}
      unlinking={unlink.isPending}
      onConfirmUnlink={() => {
        if (asking !== null) unlink.mutate(asking);
        setAsking(null);
      }}
      onCancel={() => setAsking(null)}
    />
  );
}

/**
 * This phone's preview setting. Only Android keeps it so far: iOS posts no
 * notifications until iOS push exists (C112), so there is nothing to switch.
 */
export function NotificationsSection() {
  const theme = useTheme();
  const settings = useNotificationSettings();
  const change = useSetPreviews();
  if (theme.platform !== "android") return null;
  const previews = settings.data?.previews;
  return (
    <NotificationsGroup
      previews={previews}
      saving={change.isPending}
      caption={previewCaption({
        failed: settings.isError || change.isError,
        previews,
      })}
      onChange={(value: boolean) => change.mutate(value)}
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
  return (
    <StorageGroup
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
