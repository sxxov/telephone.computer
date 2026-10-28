import { useEffect } from "react";
import { snackbar } from "../../ui";
import { snackbarSlot } from "../../ui/overlays/snackbar";
import { CONNECTIONS_NOTICE_AFTER_MS } from "../../limits";
import { CONNECTIONS_OPENING } from "../connections/api";
import { PILLS_WAIT_MS } from "../../limits";
import { systemTimers, type Timers } from "../../timers";
import { useWaitedPast } from "../../useWaitedPast";
import type { Membership } from "../groups/view";
import type { ChatList } from "./api";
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

/** Whether the connections are opening, and what that and the Space's chats, the Spaces and their counts leave to wait for. */
export function useChatsWaiting(
  status: string,
  reading: ChatList["reading"],
  spaces: r<{ groupsSettled: boolean; countsSettled: boolean }>,
  membership: r<Membership>,
): ChatsWaiting {
  const connecting = status === CONNECTIONS_OPENING;
  useConnectionsNotice(connecting);
  const patient = useWaitedPast(
    connecting ||
      reading !== null ||
      !spaces.groupsSettled ||
      !spaces.countsSettled,
    PILLS_WAIT_MS,
  );
  return waitingOf({
    connecting,
    reading,
    ...spaces,
    membership,
    patient,
  });
}
