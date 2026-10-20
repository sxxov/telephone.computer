import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Whether the person has asked the system for less motion: null until the system answers. */
type ReducedMotion = { readonly current: boolean | null };

/**
 * The system's Reduce Motion setting, read at start and kept current: the one
 * place the app asks (DL-16). Motion the kit draws itself swaps for a fade or
 * for no movement while it is on (ui-library.md §5.5).
 *
 * It is a ref, so a gesture handler made once reads the setting at the moment
 * it runs; a change also draws the caller again, so what a render or an
 * effect reads from it is current too. It is null until the system answers:
 * a caller that would start a motion waits for it.
 */
export function useReducedMotion(): ReducedMotion {
  const reduced = useRef<boolean | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    let live = true;
    const settle = (on: boolean) => {
      reduced.current = on;
      redraw((count: number) => count + 1);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then((on: boolean) => {
      if (live) settle(on);
    });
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
