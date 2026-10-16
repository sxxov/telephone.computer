import { useEffect, useState } from "react";

/**
 * The time in milliseconds, read again every second while `running`: a
 * countdown on screen. The clock is the screen's; nothing on a server waits on it.
 */
export function useTick(running: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}
