import { useEffect, useRef, useState } from "react";

/**
 * Whether to tell something that is true now: not until it has been true for
 * `afterMs` (a wait that ends quickly is never told), and once told, not for
 * less than `minMs` (a notice that came up is read, never a flash away). One
 * timer at a time, no polling.
 */
export function useHeldNotice(
  active: boolean,
  afterMs: number,
  minMs: number,
): boolean {
  const [shown, setShown] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (active === shown) return;
    const wait = active
      ? afterMs
      : Math.max(0, minMs - (Date.now() - since.current));
    const timer = setTimeout(() => {
      since.current = Date.now();
      setShown(active);
    }, wait);
    return () => clearTimeout(timer);
  }, [active, shown, afterMs, minMs]);
  return shown;
}
