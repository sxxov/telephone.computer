import { useEffect } from "react";
import { snackbar } from "../../ui";
import { snackbarSlot } from "../../ui/overlays/snackbar";
import { CONNECTIONS_NOTICE_AFTER_MS } from "../../limits";
import { CONNECTIONS_OPENING } from "../connections/api";
import { systemTimers, type Timers } from "../../timers";
import type { Membership } from "../groups/view";
import { waitingOf, type ChatsWaiting } from "./waiting-state";

/**
 * Says "Opening connections" as a transient notice over the chats (OWN-6, T17): a system glass capsule on iOS, the
 * Material snackbar on Android. It floats, so its coming and going moves nothing, and it says nothing when the
 * connections open at once. It goes as soon as they are open, unless something else has taken the snackbar by then.
 */
function useConnectionsNotice(
  opening: boolean,
  timers: r<Timers> = systemTimers,
): void {
  useEffect(() => {
    if (!opening) return undefined;
    let shown = false;
    const stop = timers.after(CONNECTIONS_NOTICE_AFTER_MS, () => {
      shown = true;
      snackbar.notify(CONNECTIONS_OPENING);
    });
    return () => {
      stop();
      if (!shown) return;
      let current: string | null = null;
      snackbarSlot.subscribe((message) => {
        current = message?.text ?? null;
      })();
      if (current === CONNECTIONS_OPENING) snackbarSlot.clear();
    };
  }, [opening, timers]);
}

/** Whether the connections are opening, and what that and the Space's chats leave to wait for. */
export function useChatsWaiting(
  status: string,
  membership: r<Membership>,
): ChatsWaiting {
  const connecting = status === CONNECTIONS_OPENING;
  useConnectionsNotice(connecting);
  return waitingOf({ connecting, membership });
}
