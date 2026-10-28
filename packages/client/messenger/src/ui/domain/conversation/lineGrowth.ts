import { useEffect, useRef } from "react";
import { Animated } from "react-native";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";

/**
 * A length that moves to a new value on one short spring, from the second render on: the first render draws it at its value, so a
 * bubble that opens with its memory known never moves. A one-line bubble whose memory arrives after it was drawn gains the
 * sparkle's line this way, not in one frame (LT-1, T13: nothing visible moves in a jump). It does not overshoot, so the rows
 * under the bubble settle once; with Reduce Motion it is set at once. A layout length cannot run on the native driver.
 */
export function useLineGrowth(target: number): Animated.Value {
  const value = useRef(new Animated.Value(target));
  const drawn = useRef(false);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!drawn.current) {
      drawn.current = true;
      return;
    }
    if (reduced.current === true) {
      value.current.setValue(target);
      return;
    }
    Animated.spring(value.current, {
      toValue: target,
      ...physics(MOTION_ROLES.spatial.default),
      overshootClamping: true,
      useNativeDriver: false,
    }).start();
  }, [target]);
  return value.current;
}
