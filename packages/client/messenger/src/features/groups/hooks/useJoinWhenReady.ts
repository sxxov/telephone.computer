import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useFirstRunActive } from "../../auth/api";
import { useAccountMutation, type ReadyAccount } from "../api";
import { readyToJoin, runHeldJoin } from "../pending-invite";
import { joinSpace } from "../requests";
import { usePendingInvite } from "./usePendingInvite";

/**
 * Joins a Space whose invite link was opened, once the phone is signed in
 * and out of its first run, then opens the Space with Chats below it.
 */
export function useJoinWhenReady(account: ReadyAccount): void {
  const router = useRouter();
  const firstRunActive = useFirstRunActive();
  const token = readyToJoin(usePendingInvite(), firstRunActive);
  const join = useAccountMutation(account, (held: string) =>
    joinSpace(account.api.client, held),
  );
  useEffect(() => {
    if (token === null) return;
    void runHeldJoin(join.mutateAsync, (error: unknown) =>
      Sentry.captureException(error),
    ).then((groupId: string | null) => {
      if (groupId === null) return;
      // Chats below, the Space above, as after creating one.
      router.dismissTo("/chats");
      router.push({ pathname: "/groups/[id]", params: { id: groupId } });
    });
  }, [token]);
}
