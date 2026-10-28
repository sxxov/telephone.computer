import { useEffect, useState } from "react";
import { snackbar } from "../../ui";
import { snackbarSlot } from "../../ui/overlays/snackbar";
import { CONNECTIONS_NOTICE_AFTER_MS } from "../../limits";
import { CONNECTIONS_OPENING } from "../connections/api";
import { PILLS_WAIT_MS } from "../../limits";
import { systemTimers, type Timers } from "../../timers";
import type { Membership } from "../groups/view";
import type { ChatList } from "./api";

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

/**
 * Whether a wait that should be short has gone on past `ms` while `waiting`: the pills wait for the server's Spaces
 * and then show what they have.
 */
function useWaitedPast(
  waiting: boolean,
  ms: number,
  timers: r<Timers> = systemTimers,
): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!waiting) {
      setPast(false);
      return undefined;
    }
    return timers.after(ms, () => setPast(true));
  }, [waiting, ms, timers]);
  return waiting && past;
}

/** What Chats waits on, so it draws skeletons for it and never an empty list or pills that grow (OWN-6, T13). */
export type ChatsWaiting = {
  /** The connections are opening. */
  connecting: boolean;
  /** The list's content is not decided yet: the connections opening, or a Space's chats being checked. */
  settling: boolean;
  /** The pills' Spaces or counts are still being read (and the wait has not run out). */
  pills: boolean;
};

/** Whether the connections are opening, and what that and the Space's chats, the Spaces and their counts leave to wait for. */
export function useChatsWaiting(
  status: string,
  reading: ChatList["reading"],
  spaces: r<{ groupsSettled: boolean; countsSettled: boolean }>,
  membership: r<Membership>,
): ChatsWaiting {
  const connecting = status === CONNECTIONS_OPENING;
  useConnectionsNotice(connecting);
  const waiting =
    connecting ||
    reading !== null ||
    !spaces.groupsSettled ||
    !spaces.countsSettled;
  const patient = useWaitedPast(waiting, PILLS_WAIT_MS);
  const checkingSpace =
    membership.kind === "pending" ||
    (membership.kind === "listed" && !membership.complete);
  return {
    connecting,
    settling: connecting || checkingSpace,
    pills: waiting && !patient,
  };
}
