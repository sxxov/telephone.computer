import type { LocalConnection } from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { readModelKeys, type NativeBridge } from "../../native/read-model";
import { connectionKeys } from "./keys";

/** The source networks the connector runtime holds a connector for, in the order they open. */
const SOURCE_NETWORKS = [
  "whatsapp",
  "facebook_messenger",
  "instagram",
] as const satisfies readonly SourceNetwork[];

/** What an unlink leaves of the network's relay push registration. */
export type PushRegistrationOutcome = "removed" | "none" | "kept";

export type UnlinkDeps = {
  readonly bridge: Pick<NativeBridge, "unlinkAccount">;
  /** Ends the app's hold on the network's connector, so the native layer drops it. */
  readonly close: (network: SourceNetwork) => Promise<void>;
  /** Revokes the network's relay registration and forgets it; rejects when the relay does not answer. */
  readonly removePushRegistration: (
    network: SourceNetwork,
  ) => Promise<"removed" | "none">;
  readonly report: (error: unknown) => void;
};

/**
 * Unlinks one source account from this phone (M10, U09). The connector
 * runtime logs it out at the source, stops its sync, gives back its upload
 * locks and erases the account's connector (native/unlink.ts); that must
 * succeed, or nothing else happens. The app then lets go of the connector
 * and removes the network's relay push registration, which only keeps its
 * stored record when the relay cannot be reached.
 */
export async function unlinkAccount(
  deps: r<UnlinkDeps>,
  account: r<LinkedLocalAccount>,
): Promise<{ pushRegistration: PushRegistrationOutcome }> {
  const { network, connectionId, generation } = account.connection;
  await deps.bridge.unlinkAccount({
    network,
    connectionId,
    generation,
    accountId: account.accountId,
  });
  // The runtime closed itself: dropping the app's hold lets the next open start clean.
  await deps.close(network).catch((error: unknown) => deps.report(error));
  try {
    return { pushRegistration: await deps.removePushRegistration(network) };
  } catch (error) {
    deps.report(error);
    return { pushRegistration: "kept" };
  }
}

/** The parts of TanStack's QueryClient an unlink uses. */
export interface UnlinkCache {
  removeQueries(filters: r<{ queryKey: readonly unknown[] }>): void;
  invalidateQueries(
    filters: r<{ queryKey: readonly unknown[] }>,
  ): Promise<void>;
}

/** Everything the app cached about an unlinked network's chats is gone, and its accounts are read again. */
export async function refreshAfterUnlink(
  cache: r<UnlinkCache>,
  network: SourceNetwork,
): Promise<void> {
  cache.removeQueries({ queryKey: readModelKeys.ofNetwork(network) });
  await cache.invalidateQueries({
    queryKey: [...connectionKeys.accounts, network],
  });
}

export type EraseDeps = {
  readonly bridge: Pick<NativeBridge, "eraseLocalData">;
  readonly open: (network: SourceNetwork) => Promise<LocalConnection>;
  readonly close: (network: SourceNetwork) => Promise<void>;
  readonly report: (error: unknown) => void;
};

/**
 * Erases what each network's connector holds on this phone: every account
 * logged out at its source, and the local database (M10, P3-15). One that
 * fails does not stop the others; it answers the networks that could not be
 * erased, empty when all were.
 */
export async function eraseConnectors(
  deps: r<EraseDeps>,
  networks: readonly SourceNetwork[] = SOURCE_NETWORKS,
): Promise<SourceNetwork[]> {
  const failed: SourceNetwork[] = [];
  for (const network of networks) {
    try {
      const { connectionId, generation } = await deps.open(network);
      await deps.bridge.eraseLocalData({ network, connectionId, generation });
    } catch (error) {
      deps.report(error);
      failed.push(network);
    }
    await deps.close(network).catch((error: unknown) => deps.report(error));
  }
  return failed;
}
