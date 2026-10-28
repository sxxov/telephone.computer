import { useEffect, useRef, useState } from "react";
import { Animated } from "react-native";
import { MOTION_ROLES } from "../theme/motion";

/** A skeleton drawn over native rows that have arrived under it. */
export type CoverFade = {
  /** The skeleton is still drawn: while the rows wait, while it holds over them, and while it fades out. */
  covered: boolean;
  /** The skeleton's opacity: 1 until it gives way, then 0 over `MOTION_ROLES.loading.reveal`. */
  opacity: Animated.Value;
};

/**
 * The reveal of native rows (OWN-6, T13): the hosted skeleton stays drawn over
 * the rows that replace it, whole for `settle` while SwiftUI or Compose draws
 * them (their first frames, and an Android row's glyphs, come a frame or two
 * after React hands them over), then fades out over `reveal`, so the rows
 * show through it. `waiting` is true while the rows are read. Rows there at
 * first paint (they came from local data) are drawn at once, with no skeleton.
 *
 * The fade starts from a timer, not from the commit that brings the rows: an
 * animation started in a commit does not reach views that are not on screen yet
 * (UL-69), and the hold is what covers them.
 */
export function useCoverFade(waiting: boolean): CoverFade {
  const waited = useRef(waiting);
  const opacity = useRef(new Animated.Value(1)).current;
  const [covered, setCovered] = useState(waiting);
  useEffect(() => {
    if (waiting) {
      waited.current = true;
      // Setting the value ends a fade still running.
      opacity.setValue(1);
      setCovered(true);
      return undefined;
    }
    if (!waited.current) return undefined;
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    });
    let live = true;
    const timer = setTimeout(() => {
      if (!live) return;
      fade.start((result: r<{ finished: boolean }>) => {
        if (!live || !result.finished) return;
        waited.current = false;
        setCovered(false);
      });
    }, MOTION_ROLES.loading.settle);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [waiting, opacity]);
  return { covered, opacity };
}
