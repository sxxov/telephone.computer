import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { countAt } from "../gift";

/**
 * A count that rises from 0 to `total` as the screen opens (the import gift), one frame at a time, and is
 * `total` at once when the system asks for less motion. It stops when the screen goes.
 */
export function useCountUp(total: number): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let live = true;
    let frame: number | undefined;
    const rise = () => {
      const start = Date.now();
      const step = () => {
        if (!live) return;
        const next = countAt(Date.now() - start, total);
        setValue(next);
        if (next < total) frame = requestAnimationFrame(step);
      };
      step();
    };
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced: boolean) => {
      if (!live) return;
      if (reduced) setValue(total);
      else rise();
    });
    return () => {
      live = false;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [total]);
  return value;
}
