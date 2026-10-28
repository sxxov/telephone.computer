import { InvitationToken } from "@common/contracts/http/groups";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { useAccount } from "../../account/api";
import { JoinLinkView } from "../components/join/JoinLinkView";
import { usePendingInvite } from "../hooks/usePendingInvite";
import { joinViewState, pendingInvite } from "../pending-invite";

/**
 * `join/[token]`: where a Space invite link (`telephone-computer://join/<token>`)
 * opens. It holds the token; `JoinPendingInvite` joins when the phone is signed
 * in and out of its first run, and opens the Space.
 */
export function JoinLinkScreen() {
  const params = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const state = usePendingInvite();
  const account = useAccount();
  const token = InvitationToken.allows(params.token) ? params.token : null;
  useEffect(() => {
    if (token !== null) pendingInvite.hold(token);
  }, [token]);
  const toChats = () => {
    pendingInvite.dismiss();
    router.replace("/chats");
  };
  return (
    <JoinLinkView
      state={joinViewState(token, state)}
      onRetry={() => {
        pendingInvite.retry();
        // A join that could not start because the account was unreadable reads it again.
        if (account.isError) void account.refetch();
      }}
      onChats={toChats}
      onClose={toChats}
    />
  );
}
