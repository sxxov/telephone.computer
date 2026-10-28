import { useEffect, useState } from "react";
import { systemTimers, type Timers } from "../../timers";

const MINUTE_MS = 60_000;

/** The start of the minute `time` falls in. */
function minuteOf(time: number): number {
  return time - (time % MINUTE_MS);
}

/**
 * The time to the minute, read again when each minute begins (one timer, re-armed from the clock each time, so a
 * sleeping phone catches up at once). A screen that sets times in words draws from it: its rows are drawn again once
 * a minute, never at every render of the screen (OWN-6, `Date.now()` in a render made every row new each time).
 */
export function useMinute(timers: r<Timers> = systemTimers): number {
  const [minute, setMinute] = useState(() => minuteOf(timers.now()));
  useEffect(() => {
    let cancel = (): void => {};
    const arm = (): void => {
      cancel = timers.after(MINUTE_MS - (timers.now() % MINUTE_MS), () => {
        setMinute(minuteOf(timers.now()));
        arm();
      });
    };
    // The minute may have turned between the first render and this effect.
    setMinute(minuteOf(timers.now()));
    arm();
    return () => cancel();
  }, [timers]);
  return minute;
}
