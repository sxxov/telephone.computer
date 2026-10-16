import { useSyncExternalStore } from "react";
import { pendingInvite, type InviteState } from "../pending-invite";

/** Where the opened Space invite link has got to. */
export function usePendingInvite(): InviteState {
  return useSyncExternalStore(pendingInvite.subscribe, pendingInvite.getState);
}
