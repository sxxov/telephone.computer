import {
  MAX_LINKED_ACCOUNT_PAGE,
  type LinkedAccountPage,
  type LocalConnection,
} from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import { infiniteQueryOptions } from "@tanstack/react-query";
import {
  listLinkedAccounts,
  openConnector,
  type LinkedLocalAccount,
} from "../../connectors/runtime";
import { ACCOUNT_STALE_MS } from "../../limits";
import { connectionKeys } from "./keys";

export type AccountPage = {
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

/**
 * One network's linked accounts, read a page at a time: the options the screens' read (`useLinkedAccounts`) and the
 * launch's first read share, so what the launch read is what the first screen finds in the cache.
 */
export function accountsQuery(network: SourceNetwork) {
  return infiniteQueryOptions({
    queryKey: [...connectionKeys.accounts, network],
    queryFn: ({ pageParam }: r<{ pageParam: string | null }>) =>
      readAccountPage(network, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<AccountPage>) => last.next,
    staleTime: ACCOUNT_STALE_MS,
  });
}
