import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether the person has asked the system for less transparency (Reduce Transparency, iOS), read at start and kept current: a
 * blur the page draws itself gives way to the plain tone then (the system makes its own materials solid by itself).
 */
export function useReducedTransparency(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then((on: boolean) => {
      if (live) setReduced(on);
    });
    const watch = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setReduced,
    );
    return () => {
      live = false;
      watch.remove();
    };
  }, []);
  return reduced;
}
