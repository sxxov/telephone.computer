import type { LocalConnection } from "@common/contracts/connector";
import type { LinkedLocalAccount } from "../../connectors/runtime";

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
