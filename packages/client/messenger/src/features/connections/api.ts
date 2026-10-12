import {
  MAX_LINKED_ACCOUNT_PAGE,
  type LinkedAccountPage,
  type LocalConnection,
} from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import {
  useInfiniteQuery,
  type InfiniteData,
  type UseInfiniteQueryResult,
} from "@tanstack/react-query";
import { useMemo } from "react";
import {
  listLinkedAccounts,
  openConnector,
  type LinkedLocalAccount,
} from "../../connectors/runtime";

export const connectionKeys = {
  accounts: ["connections", "accounts"] as const,
};

type AccountPage = { accounts: LinkedLocalAccount[]; next: string | null };
type AccountsQuery = UseInfiniteQueryResult<
  InfiniteData<AccountPage, string | null>
>;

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
  afterStatus: AccountsQuery["status"] | null,
): AccountsQuery {
  return useInfiniteQuery({
    queryKey: [...connectionKeys.accounts, network],
    queryFn: ({ pageParam }) => readAccountPage(network, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<AccountPage>) => last.next,
    enabled: afterStatus !== "pending",
  });
}

type NetworkState = {
  network: SourceNetwork;
  pending: boolean;
  failed: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  load: () => void;
};

function networkState(
  network: SourceNetwork,
  query: r<
    Pick<
      AccountsQuery,
      "status" | "isError" | "hasNextPage" | "isFetchingNextPage"
    >
  >,
  fetchNextPage: AccountsQuery["fetchNextPage"],
): NetworkState {
  return {
    network,
    pending: query.status === "pending",
    failed: query.isError,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    load: () => void fetchNextPage(),
  };
}

export type LinkedAccounts = {
  accounts: LinkedLocalAccount[];
  status: string;
  whatsapp: "loading" | "ready" | "unavailable";
  more: { network: SourceNetwork; load: () => void }[];
  loadingMore: boolean;
};

function inventoryStatus(networks: readonly r<NetworkState>[]): string {
  if (networks.some((state: r<NetworkState>) => state.pending))
    return "Opening connections";
  const unavailable = networks
    .filter((state: r<NetworkState>) => state.failed)
    .map((state: r<NetworkState>) => state.network);
  return unavailable.length === 0
    ? "Connections ready"
    : `${unavailable.join(", ")} unavailable`;
}

/** Accounts linked on this phone, per network, one page at a time. */
export function useLinkedAccounts(): LinkedAccounts {
  const whatsapp = useNetworkAccounts("whatsapp", null);
  const messenger = useNetworkAccounts("facebook_messenger", whatsapp.status);
  const instagram = useNetworkAccounts("instagram", messenger.status);
  const accounts = useMemo(
    () =>
      [whatsapp.data, messenger.data, instagram.data].flatMap(
        (data: r<InfiniteData<AccountPage, string | null>> | undefined) =>
          data?.pages.flatMap((page: r<AccountPage>) => page.accounts) ?? [],
      ),
    [whatsapp.data, messenger.data, instagram.data],
  ) as LinkedLocalAccount[];
  const networks = [
    networkState("whatsapp", whatsapp, whatsapp.fetchNextPage),
    networkState("facebook_messenger", messenger, messenger.fetchNextPage),
    networkState("instagram", instagram, instagram.fetchNextPage),
  ];
  const [whatsappState] = networks;
  return {
    accounts,
    status: inventoryStatus(networks),
    whatsapp: whatsappState?.failed
      ? "unavailable"
      : whatsappState?.pending
        ? "loading"
        : "ready",
    more: networks.filter((state: r<NetworkState>) => state.hasMore),
    loadingMore: networks.some((state: r<NetworkState>) => state.loadingMore),
  };
}
