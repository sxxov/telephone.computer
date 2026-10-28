import {
  MAX_LINKED_ACCOUNT_PAGE,
  type LinkedAccountPage,
  type LocalConnection,
} from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import {
  infiniteQueryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import {
  closeConnector,
  listLinkedAccounts,
  openConnector,
  type LinkedLocalAccount,
} from "../../connectors/runtime";
import { usePagedRead, type PagedRead } from "../../lib/query/usePagedRead";
import type { PagedState } from "../../lib/query/paged-read";
import { useReadModel } from "../../native/context";
import { removeRelayRegistration } from "../push/api";
import { connectionKeys } from "./keys";
import { refreshAfterUnlink, unlinkAccount } from "./unlink";
import { ACCOUNT_STALE_MS } from "../../limits";

type AccountPage = {
  /** The connector this page was read from, open whether or not an account is linked. */
  connection: LocalConnection;
  accounts: LinkedLocalAccount[];
  next: string | null;
};

async function readAccountPage(
  network: SourceNetwork,
  after: string | null,
): Promise<AccountPage> {
  const connection: LocalConnection = await openConnector(network);
  const page: LinkedAccountPage = await listLinkedAccounts(
    connection,
    after,
    MAX_LINKED_ACCOUNT_PAGE,
  );
  return {
    connection,
    accounts: page.accounts.map((account: r<{ accountId: string }>) => ({
      connection,
      accountId: account.accountId,
    })),
    next: page.nextAfterAccountId ?? null,
  };
}

// Connectors open one at a time, in this order, as they did before routing.
function useNetworkAccounts(
  network: SourceNetwork,
  after: PagedState | null,
): NetworkAccounts {
  const read = usePagedRead(
    infiniteQueryOptions({
      queryKey: [...connectionKeys.accounts, network],
      queryFn: ({ pageParam }) => readAccountPage(network, pageParam),
      initialPageParam: null as string | null,
      getNextPageParam: (last: r<AccountPage>) => last.next,
      enabled: after !== "pending",
      staleTime: ACCOUNT_STALE_MS,
    }),
    { pick: (page: r<AccountPage>) => page.accounts },
  );
  return { network, read };
}

type NetworkAccounts = {
  readonly network: SourceNetwork;
  readonly read: PagedRead<AccountPage, LinkedLocalAccount>;
};

type NetworkState = {
  network: SourceNetwork;
  pending: boolean;
  failed: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  load: () => void;
};

function networkState(one: r<NetworkAccounts>): NetworkState {
  return {
    network: one.network,
    pending: one.read.state === "pending",
    failed: one.read.failed,
    hasMore: one.read.hasMore,
    loadingMore: one.read.loadingMore,
    load: one.read.loadMore,
  };
}

/** Whether the phone has read each network's linked accounts: still opening, one failed, or all read. */
export type InventoryState = "loading" | "failed" | "ready";

export type LinkedAccounts = {
  accounts: LinkedLocalAccount[];
  /**
   * Every connector this phone has open, one per network, in opening order:
   * the sync service and the setup checklist run for each of them, linked or
   * not (C131). The list keeps its identity until a connector is opened again.
   */
  connections: LocalConnection[];
  status: string;
  inventory: InventoryState;
  whatsapp: "loading" | "ready" | "unavailable";
  more: { network: SourceNetwork; load: () => void }[];
  loadingMore: boolean;
};

/** `LinkedAccounts.status` while connections are still being opened, and once they all are. */
export const CONNECTIONS_OPENING = "Opening connections";
export const CONNECTIONS_READY = "Connections ready";

function inventoryState(networks: readonly r<NetworkState>[]): InventoryState {
  if (networks.some((state: r<NetworkState>) => state.pending))
    return "loading";
  return networks.some((state: r<NetworkState>) => state.failed)
    ? "failed"
    : "ready";
}

function inventoryStatus(networks: readonly r<NetworkState>[]): string {
  if (networks.some((state: r<NetworkState>) => state.pending))
    return CONNECTIONS_OPENING;
  const unavailable = networks
    .filter((state: r<NetworkState>) => state.failed)
    .map((state: r<NetworkState>) => state.network);
  return unavailable.length === 0
    ? CONNECTIONS_READY
    : `${unavailable.join(", ")} unavailable`;
}

/** Accounts linked on this phone, per network, one page at a time. */
export function useLinkedAccounts(): LinkedAccounts {
  const whatsapp = useNetworkAccounts("whatsapp", null);
  const messenger = useNetworkAccounts(
    "facebook_messenger",
    whatsapp.read.state,
  );
  const instagram = useNetworkAccounts("instagram", messenger.read.state);
  const accounts = useMemo(
    () =>
      [whatsapp, messenger, instagram].flatMap(
        (one: r<NetworkAccounts>) => one.read.items,
      ),
    [whatsapp.read.items, messenger.read.items, instagram.read.items],
  ) as LinkedLocalAccount[];
  // A connector opened again (after an unlink, say) has a new generation.
  const connections = useMemo(
    () =>
      [whatsapp, messenger, instagram].flatMap((one: r<NetworkAccounts>) => {
        const first = one.read.pages[0]?.connection;
        return first === undefined ? [] : [first];
      }),
    [whatsapp.read.pages, messenger.read.pages, instagram.read.pages],
  );
  const networks = [whatsapp, messenger, instagram].map(networkState);
  const [whatsappState] = networks;
  return {
    accounts,
    connections,
    status: inventoryStatus(networks),
    inventory: inventoryState(networks),
    whatsapp: whatsappState?.failed
      ? "unavailable"
      : whatsappState?.pending
        ? "loading"
        : "ready",
    more: networks.filter((state: r<NetworkState>) => state.hasMore),
    loadingMore: networks.some((state: r<NetworkState>) => state.loadingMore),
  };
}

/**
 * Unlinks one account from this phone: the connector runtime logs it out at
 * the source, stops its sync, gives back its upload locks and erases its
 * connector, and the relay push registration goes with it (M10).
 */
export function useUnlinkAccount() {
  const queryClient = useQueryClient();
  const { bridge } = useReadModel();
  return useMutation({
    mutationFn: (account: r<LinkedLocalAccount>) =>
      unlinkAccount(
        {
          bridge,
          close: (network: SourceNetwork) => closeConnector(network),
          removePushRegistration: removeRelayRegistration,
          report: (error: unknown) => Sentry.captureException(error),
        },
        account,
      ),
    onSettled: (_outcome, _error, account) =>
      refreshAfterUnlink(queryClient, account.connection.network),
  });
}
