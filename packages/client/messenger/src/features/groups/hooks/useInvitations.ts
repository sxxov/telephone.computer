import {
  infiniteQueryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { AppState } from "react-native";
import { usePagedRead } from "../../../lib/query/usePagedRead";
import { useAccountMutation, type ReadyAccount } from "../api";
import {
  acceptInvitation,
  declineInvitation,
  inviteEmails,
  readReceivedInvitations,
  readSpaceInvitationsPage,
  type SpaceInvitationsPage,
} from "../invitations";
import { groupKeys } from "../queries";
import { revokeInvitation } from "../requests";

/**
 * A Space's unanswered invites, for its owner or an admin: the list on the invite page. The read stays idle
 * unless `enabled`.
 */
export function useSpaceInvitations(
  account: ReadyAccount,
  groupId: string,
  enabled: boolean,
) {
  const read = usePagedRead(
    {
      ...infiniteQueryOptions({
        queryKey: groupKeys.invitations(account.userId, groupId),
        queryFn: ({ pageParam, signal }) =>
          readSpaceInvitationsPage(
            account.api.client,
            groupId,
            pageParam,
            signal,
          ),
        initialPageParam: null as string | null,
        getNextPageParam: (last: r<SpaceInvitationsPage>) =>
          last.kind === "listed" ? last.next : null,
      }),
      enabled,
    },
    {
      pick: (page: r<SpaceInvitationsPage>) =>
        page.kind === "listed" ? page.items : [],
    },
  );
  return { ...read, pending: enabled && read.state === "pending" };
}

/** Invites addresses to an existing Space: they receive the invite at once (C137). */
export function useSendInvites(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (emails: readonly string[]) =>
    inviteEmails(account.api.client, groupId, emails),
  );
}

/** Takes back an invite nobody has answered; inviting the address again sends a new one. */
export function useRevokeInvitation(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (invitationId: string) =>
    revokeInvitation(account.api.client, groupId, invitationId),
  );
}

/**
 * The invites waiting for the signed-in person's address (C137), read when the app opens and each time it comes
 * back to the front (an event, not a timer).
 */
export function useReceivedInvitations(
  account: ReadyAccount,
  enabled: boolean,
) {
  const queryClient = useQueryClient();
  const key = groupKeys.received(account.userId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      readReceivedInvitations(account.api.client, signal),
    enabled,
  });
  useEffect(() => {
    if (!enabled) return undefined;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active")
        void queryClient.invalidateQueries({ queryKey: key });
    });
    return () => subscription.remove();
  }, [enabled, account.userId]);
  return query.data ?? [];
}

/** Accepts or declines an invite; the Spaces and the invites are read again after. */
export function useAnswerInvitation(account: ReadyAccount) {
  return useAccountMutation(
    account,
    async (answer: r<{ invitationId: string; join: boolean }>) =>
      answer.join
        ? acceptInvitation(account.api.client, answer.invitationId)
        : {
            kind: await declineInvitation(
              account.api.client,
              answer.invitationId,
            ),
          },
  );
}
