import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useAccountMutation, type ReadyAccount } from "../api";
import { inviteLinksQuery } from "../queries";
import {
  createInviteLink,
  revokeInviteLink,
  type ActiveLink,
  type InviteLinksPage,
} from "../requests";

/**
 * A Space's invite links that can still admit people, a page at a time. The
 * read stays idle unless `enabled`: only the owner and admins may read them.
 */
export function useInviteLinks(
  account: ReadyAccount,
  groupId: string,
  enabled: boolean,
) {
  const query = useInfiniteQuery({
    ...inviteLinksQuery(account.api.client, account.userId, groupId),
    enabled,
  });
  const items = useMemo(
    () =>
      query.data?.pages.flatMap((page: r<InviteLinksPage>) =>
        page.kind === "listed" ? page.items : [],
      ) ?? [],
    [query.data],
  );
  return {
    items: items as readonly ActiveLink[],
    pending: enabled && query.isPending,
    failed: query.isError,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    retry: () => void query.refetch(),
  };
}

/** Makes an invite link for the Space; the answer holds its token, shown once. */
export function useCreateInviteLink(account: ReadyAccount, groupId: string) {
  return useAccountMutation<void, Awaited<ReturnType<typeof createInviteLink>>>(
    account,
    () => createInviteLink(account.api.client, groupId),
  );
}

export function useRevokeInviteLink(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (linkId: string) =>
    revokeInviteLink(account.api.client, groupId, linkId),
  );
}
