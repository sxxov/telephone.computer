import { useAccount } from "../../account/api";
import { usePaidAccount, type ReadyAccount } from "../api";
import { useJoinUnreachable } from "../hooks/useJoinUnreachable";
import { useJoinWhenReady } from "../hooks/useJoinWhenReady";
import { ReceivedInvitations } from "./ReceivedInvitations";

function JoinWhenReady(props: r<{ account: ReadyAccount }>) {
  useJoinWhenReady(props.account);
  return null;
}

/**
 * Joins a Space whose invite link was opened, once the phone is signed in and
 * out of its first run: a signed-out person signs in first and the link waits.
 * It also asks about the invites waiting for the address the person signed in
 * with (C137), in the app's dialog; it draws nothing else. An account that
 * cannot be read says so to the held link, so its page shows "Could not join"
 * with Try again and not a spinner for good.
 */
export function JoinPendingInvite() {
  const paid = usePaidAccount();
  const account = useAccount();
  useJoinUnreachable(account.isError && !account.isFetching);
  return paid.kind === "ready" ? (
    <>
      <JoinWhenReady account={paid.account} />
      <ReceivedInvitations account={paid.account} />
    </>
  ) : null;
}
