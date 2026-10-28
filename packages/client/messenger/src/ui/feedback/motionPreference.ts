import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether the person has asked the system for less motion, asked once when the
 * kit loads (T13). The system answers over the bridge, and a screen that waits
 * for that answer when it mounts waits for the JavaScript thread too: opening a
 * conversation holds it for about 700 ms, and the skeleton's band stood still
 * the whole time. Asked at load, the answer is there when the first skeleton is
 * drawn. `null` until the system has answered.
 */
let known: boolean | null = null;
void AccessibilityInfo.isReduceMotionEnabled().then((on: boolean) => {
  known = on;
});

/**
 * The system's Reduce Motion setting, read at once from what the kit asked at
 * load, and kept current by asking again and listening while the caller is
 * mounted. `null` only if the system has not answered at all yet.
 */
export function useReducedMotionNow(): boolean | null {
  const [reduced, setReduced] = useState<boolean | null>(known);
  useEffect(() => {
    let live = true;
    const settle = (on: boolean) => {
      known = on;
      if (live) setReduced(on);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then(settle);
    const watch = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      settle,
    );
    return () => {
      live = false;
      watch.remove();
    };
  }, []);
  return reduced;
}
