import { useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useReducedMotion } from "../../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../../theme/motion";
import { useTheme } from "../../../theme/useTheme";

/** How long the strip takes to go back into the field: the effects spring settles in about this. */
const EXIT_MS = 160;

/**
 * How the strip comes and goes (OWN-2, T13): it rises out of the field on the spatial default spring, fading in as it
 * clears the field, and goes back into it, fading out, so it never pops in or out. Its height (and the gap above the
 * row) is told to the timeline as `onRise`, which rises on the same spring (the timeline's own `rise`), so the messages
 * make room as the strip does. A strip that is leaving takes no room at once (it is drawn above where it was, out of the
 * layout), so the timeline settles as the strip goes. Reduce Motion: a fade.
 */
export function useEmergence(
  leaving: boolean,
  onRise: ((px: number) => void) | undefined,
) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  // Reanimated's value, not React Native's native-driven one: that one left the strip where its spring was at the last commit (13 pt
  // above its slot) until the next touch committed it again (UL-71-PUSH-6 N5); this one is the view's own, whatever commits.
  const progress = useSharedValue(0);
  const [height, setHeight] = useState(0);
  const room = height + theme.layout.item;
  const laid = height > 0;
  useEffect(() => {
    if (leaving) {
      progress.value = withTiming(0, { duration: EXIT_MS });
      return;
    }
    if (!laid) return;
    const start = () => {
      if (reduced.current === true)
        progress.value = withTiming(1, {
          duration: MOTION_ROLES.duration.fade,
        });
      else
        progress.value = withSpring(1, physics(MOTION_ROLES.spatial.default));
    };
    // Invisible until the strip, whose glass host lays itself out after React Native has, is laid out: two frames, so no frame shows it half laid out.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(start);
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [leaving, laid]);
  useEffect(() => {
    onRise?.(leaving || height === 0 ? 0 : room);
  }, [leaving, room]);
  // Gone with the strip: the timeline's room goes too.
  useEffect(() => () => onRise?.(0), []);
  const still = reduced.current === true;
  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    // A layout offset, not a transform: a glass host under a transformed view stayed where its spring left it (UL-71-PUSH-6 N5).
    top: (1 - progress.value) * (still ? 0 : room),
  }));
  return {
    measure: (event: r<LayoutChangeEvent>) =>
      setHeight(event.nativeEvent.layout.height),
    style,
    leavingStyle: leaving
      ? ({ position: "absolute", left: 0, right: 0, top: -room } as const)
      : null,
  };
}
