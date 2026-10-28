import type { ReadAccountStatusResponse } from "@common/contracts/native/account";
import type { SyncStatusChange } from "@common/contracts/native/sync";
import {
  useQueries,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { ConnectorRuntime } from "../../../modules/connector-runtime";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { subscribeSyncStatusChange } from "../../native/bridge";
import { useReadModel } from "../../native/context";
import type { ReadConnection } from "../../native/read-model";
import {
  accountNotices,
  distinctNotices,
  readAccountStatus,
  recoveredAccounts,
  type AccountNotice,
  type AccountState,
} from "./account-status";
import { ACCOUNT_STALE_MS } from "../../limits";

const accountStatusKeys = {
  connection: (connection: r<ReadConnection>) =>
    [
      "accountStatus",
      connection.network,
      connection.connectionId,
      connection.generation,
    ] as const,
  account: (account: r<LinkedLocalAccount>) =>
    [
      ...accountStatusKeys.connection(account.connection),
      account.accountId,
    ] as const,
};

/**
 * Each linked account's platform policy state (C130), read again whenever
 * the runtime hints that a connection's status changed: a rate limit
 * starting or ending, a ban or checkpoint, or the source speaking after a
 * quiet spell. Nothing polls. `onRecovered` is told which accounts were held
 * back and no longer are, so the sends that waited are delivered again.
 */
export function useAccountStatuses(
  accounts: readonly r<LinkedLocalAccount>[],
  onRecovered?: r<(recovered: readonly r<LinkedLocalAccount>[]) => void>,
) {
  const { bridge } = useReadModel();
  const queryClient = useQueryClient();
  useEffect(() => {
    const subscription = subscribeSyncStatusChange(
      ConnectorRuntime,
      (change: r<SyncStatusChange>) => {
        void queryClient.invalidateQueries({
          queryKey: accountStatusKeys.connection(change),
        });
      },
    );
    return () => subscription.remove();
  }, [queryClient]);
  const statuses = useQueries({
    queries: accounts.map((account: r<LinkedLocalAccount>) => ({
      queryKey: accountStatusKeys.account(account),
      queryFn: () =>
        readAccountStatus(bridge, account.connection, account.accountId),
      staleTime: ACCOUNT_STALE_MS,
    })),
    // One state per account, in the accounts' order; unchanged states keep their identity.
    combine: (
      results: readonly r<UseQueryResult<ReadAccountStatusResponse>>[],
    ) =>
      results.map(
        (result: r<UseQueryResult<ReadAccountStatusResponse>>) => result.data,
      ),
  });
  const known = useRef(new Map<string, AccountState>());
  useEffect(() => {
    const next = new Map<string, AccountState>();
    accounts.forEach((account: r<LinkedLocalAccount>, index: number) => {
      const state = statuses[index]?.state;
      if (state !== undefined) next.set(account.accountId, state);
    });
    const recovered = recoveredAccounts(known.current, next);
    known.current = next;
    if (recovered.length > 0 && onRecovered !== undefined)
      onRecovered(
        accounts.filter((account: r<LinkedLocalAccount>) =>
          recovered.includes(account.accountId),
        ),
      );
  }, [accounts, statuses, onRecovered]);
  return statuses;
}

/**
 * What the sources hold back or ask of the linked accounts, as Chats says it
 * above the list (M12, M13): each distinct notice once, blocked ones first.
 */
export function useAccountNoticeList(
  accounts: readonly r<LinkedLocalAccount>[],
): readonly AccountNotice[] {
  const statuses = useAccountStatuses(accounts);
  return distinctNotices(accountNotices(accounts, statuses, Date.now()));
}
