import * as Sentry from "@sentry/react-native";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { useFirstRunActive } from "../../auth/api";
import { useAccountMutation, usePaidAccount, type ReadyAccount } from "../api";
import { usePendingInvite } from "../hooks/usePendingInvite";
import { readyToJoin, runHeldJoin } from "../pending-invite";
import { joinSpace } from "../requests";
import { ReceivedInvitations } from "./ReceivedInvitations";

function JoinWhenReady(props: r<{ account: ReadyAccount }>) {
  const { account } = props;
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
  return null;
}

/**
 * Joins a Space whose invite link was opened, once the phone is signed in and
 * out of its first run: a signed-out person signs in first and the link waits.
 * It also asks about the invites waiting for the address the person signed in
 * with (C137), in the system's dialog; it draws nothing else.
 */
export function JoinPendingInvite() {
  const paid = usePaidAccount();
  return paid.kind === "ready" ? (
    <>
      <JoinWhenReady account={paid.account} />
      <ReceivedInvitations account={paid.account} />
    </>
  ) : null;
}
