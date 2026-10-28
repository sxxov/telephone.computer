import { useEffect } from "react";
import { pendingInvite } from "../pending-invite";

/**
 * Says so when the held invite link cannot be joined because the account could not be read (`unreachable`: the
 * read failed and none is under way), so the join screen offers Try again instead of waiting for good. Try again
 * holds the link again and reads the account again, which makes `unreachable` false for the time of the read; if the
 * read fails too, this says so again.
 */
export function useJoinUnreachable(unreachable: boolean): void {
  useEffect(() => {
    if (unreachable) pendingInvite.unreachable();
  }, [unreachable]);
}
