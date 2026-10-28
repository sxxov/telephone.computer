import { useEffect, useState } from "react";
import { systemTimers, type Timers } from "./timers";

/**
 * Whether a wait that should be short has gone on past `ms` while `waiting`: a screen that holds its content back
 * until what decides it is read (Chats' pills, the chat settings' sections) shows what it has once this is true, so a
 * read that never answers never leaves it empty for good.
 */
export function useWaitedPast(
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
