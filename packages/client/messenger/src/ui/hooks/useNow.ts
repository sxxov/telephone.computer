import { useEffect, useState } from "react";

/** How often the time is read again while a countdown runs. */
const TICK_MS = 1000;

/**
 * The time in milliseconds, read again every second while `running`: a
 * countdown on screen. The clock is the screen's; nothing on a server waits on it.
 */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}
