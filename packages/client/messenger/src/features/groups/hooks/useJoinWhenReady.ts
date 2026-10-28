import * as Sentry from "@sentry/react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useFirstRunActive } from "../../auth/api";
import { useAccountMutation, type ReadyAccount } from "../api";
import { readyToJoin, runHeldJoin } from "../pending-invite";
import { groupsQuery } from "../queries";
import { joinSpace } from "../requests";
import { usePendingInvite } from "./usePendingInvite";

/**
 * Joins a Space whose invite link was opened, once the phone is signed in
 * and out of its first run, then opens the Space with Chats below it.
 */
export function useJoinWhenReady(account: ReadyAccount): void {
  const router = useRouter();
  const client = useQueryClient();
  const firstRunActive = useFirstRunActive();
  const token = readyToJoin(usePendingInvite(), firstRunActive);
  const join = useAccountMutation(account, (held: string) =>
    joinSpace(account.api.client, held),
  );
  useEffect(() => {
    if (token === null) return;
    // The Spaces list is read again once the join is answered, so the Space is in it when its page opens.
    const listed = (): Promise<void> =>
      client
        .fetchInfiniteQuery({
          ...groupsQuery(account.api.client, account.userId),
          staleTime: 0,
        })
        .then(
          () => undefined,
          (error: unknown) => {
            Sentry.captureException(error);
          },
        );
    void runHeldJoin(
      join.mutateAsync,
      (error: unknown) => Sentry.captureException(error),
      listed,
    ).then((groupId: string | null) => {
      if (groupId === null) return;
      // Chats below, the Space above, as after creating one.
      router.dismissTo("/chats");
      router.push({ pathname: "/groups/[id]", params: { id: groupId } });
    });
  }, [token]);
}
