import { useEffect, useState } from "react";

/**
 * Whether something that is true now has been true for `afterMs`: false until
 * it has, so a wait that ends quickly is never told, and false again the moment
 * it ends. One timer, no polling.
 */
export function useHeldNotice(active: boolean, afterMs: number): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!active) {
      setHeld(false);
      return;
    }
    const timer = setTimeout(() => setHeld(true), afterMs);
    return () => clearTimeout(timer);
  }, [active, afterMs]);
  return active && held;
}
