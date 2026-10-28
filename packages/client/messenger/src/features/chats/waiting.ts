import { CONNECTIONS_OPENING } from "../connections/api";
import type { Membership } from "../groups/view";
import { waitingOf, type ChatsWaiting } from "./waiting-state";

/**
 * Whether the connections are opening, and what that and the Space's chats leave to wait for. Opening the connections
 * is a background state: it is never said in a snackbar (that is for what the person did); the Chat apps row says
 * what is linked, and the list draws its placeholders only where nothing is on the phone yet.
 */
export function useChatsWaiting(
  status: string,
  membership: r<Membership>,
): ChatsWaiting {
  return waitingOf({ connecting: status === CONNECTIONS_OPENING, membership });
}
