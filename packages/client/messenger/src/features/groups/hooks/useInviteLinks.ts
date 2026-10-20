import { usePagedRead } from "../../../lib/query/usePagedRead";
import { useAccountMutation, type ReadyAccount } from "../api";
import { inviteLinksQuery } from "../queries";
import {
  createInviteLink,
  revokeInviteLink,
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
  const read = usePagedRead(
    {
      ...inviteLinksQuery(account.api.client, account.userId, groupId),
      enabled,
    },
    {
      pick: (page: r<InviteLinksPage>) =>
        page.kind === "listed" ? page.items : [],
    },
  );
  // A read that is not enabled has nothing pending: nobody waits for it.
  return { ...read, pending: enabled && read.state === "pending" };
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
