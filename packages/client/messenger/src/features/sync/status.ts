import type { LocalConnection } from "@common/contracts/connector";
import type { ReadSyncStatusResponse } from "@common/contracts/native/sync";
import type { LinkedLocalAccount } from "../../connectors/runtime";

const networkNames: Record<LocalConnection["network"], string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook_messenger: "Messenger",
};

const haltedText: Record<string, string> = {
  stopped: "not syncing",
  signed_out: "sign in to sync",
  device_unregistered: "waiting for this phone to register",
  upgrade_required: "update the app to sync",
};

/** One line saying how a connection's uploads stand; it names counts, never content. */
export function syncStatusText(
  network: LocalConnection["network"],
  status: r<ReadSyncStatusResponse> | undefined,
): string {
  const name = networkNames[network];
  if (status === undefined) return `${name} sync: checking`;
  const halted = haltedText[status.state];
  if (halted !== undefined) return `${name} sync: ${halted}`;
  const parts = [
    status.queued === 0
      ? "up to date"
      : `${String(status.queued)} to sync${status.historyRuns > 0 ? ", importing history" : ""}`,
  ];
  if (status.waitingForLock > 0)
    parts.push(`${String(status.waitingForLock)} syncing from another device`);
  if (status.notEntitled > 0)
    parts.push(`${String(status.notEntitled)} not in a paid group`);
  if (status.failed > 0) parts.push(`${String(status.failed)} failed`);
  return `${name} sync: ${parts.join(" · ")}`;
}

/** The open connections that have a linked account, once each. */
export function syncedConnections(
  accounts: readonly r<LinkedLocalAccount>[],
): LocalConnection[] {
  const seen = new Map<string, LocalConnection>();
  for (const account of accounts)
    if (!seen.has(account.connection.network))
      seen.set(account.connection.network, { ...account.connection });
  return [...seen.values()];
}
