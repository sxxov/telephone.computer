import { useEffect, useRef, useState } from "react";
import { Animated, type LayoutChangeEvent } from "react-native";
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
  const progress = useRef(new Animated.Value(0)).current;
  const [height, setHeight] = useState(0);
  const room = height + theme.layout.item;
  const laid = height > 0;
  useEffect(() => {
    if (leaving) {
      Animated.timing(progress, {
        toValue: 0,
        duration: EXIT_MS,
        useNativeDriver: true,
      }).start();
      return;
    }
    if (!laid) return;
    const start = () => {
      if (reduced.current === true)
        Animated.timing(progress, {
          toValue: 1,
          duration: MOTION_ROLES.duration.fade,
          useNativeDriver: true,
        }).start();
      else
        Animated.spring(progress, {
          toValue: 1,
          useNativeDriver: true,
          ...physics(MOTION_ROLES.spatial.default),
        }).start();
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
  return {
    measure: (event: r<LayoutChangeEvent>) =>
      setHeight(event.nativeEvent.layout.height),
    style: {
      opacity: progress,
      transform: [
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [still ? 0 : room, 0],
          }),
        },
      ],
    },
    leavingStyle: leaving
      ? ({ position: "absolute", left: 0, right: 0, top: -room } as const)
      : null,
  };
}
