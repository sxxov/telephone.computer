import type { ReadAccountProfileResponse } from "@common/contracts/native/account";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useReadModel } from "../../native/context";
import { readModelKeys } from "../../native/read-model";
import { readAccountProfile } from "./account-profile";

/**
 * Each linked account's own names (M13), in the accounts' order, undefined
 * until read. A name changes rarely, so each is read when Settings opens and
 * not kept past that.
 */
export function useAccountProfiles(
  accounts: readonly r<LinkedLocalAccount>[],
): readonly (r<ReadAccountProfileResponse> | undefined)[] {
  const { bridge } = useReadModel();
  return useQueries({
    queries: accounts.map((account: r<LinkedLocalAccount>) => ({
      queryKey: readModelKeys.accountProfile(
        account.connection,
        account.accountId,
      ),
      queryFn: () =>
        readAccountProfile(bridge, account.connection, account.accountId),
    })),
    combine: (
      results: readonly r<UseQueryResult<ReadAccountProfileResponse>>[],
    ) =>
      results.map(
        (result: r<UseQueryResult<ReadAccountProfileResponse>>) => result.data,
      ),
  });
}
