import { useEffect, useRef, type ReactNode } from "react";
import { Animated } from "react-native";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";

type RiseInProps = {
  /** The row has just been sent: it rises from the composer into its place. A row that is only drawn (scrolled to, recycled) stands where it is. */
  rise: boolean;
  children: ReactNode;
};

/**
 * A bubble that was just sent comes in as the list rises (C150): the timeline
 * glides by the room the new row takes, on the kit's glide spring
 * (`ChatScrollView`'s glide), so the bubble travels up from behind the composer
 * with every row above it, as in WhatsApp. This only fades it in over the first
 * part of that rise, so it does not show through the composer's glass before it
 * has cleared it. With Reduce Motion it is there at once.
 */
export function RiseIn(props: r<RiseInProps>) {
  const progress = useRef(new Animated.Value(props.rise ? 0 : 1));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!props.rise) return;
    if (reduced.current === true) {
      progress.current.setValue(1);
      return;
    }
    Animated.spring(progress.current, {
      toValue: 1,
      ...physics(MOTION_ROLES.spatial.glide),
      overshootClamping: true,
      useNativeDriver: true,
    }).start();
  }, []);
  return (
    <Animated.View
      style={{
        opacity: progress.current.interpolate({
          inputRange: [0, 0.35],
          outputRange: [0, 1],
          extrapolate: "clamp",
        }),
      }}
    >
      {props.children}
    </Animated.View>
  );
}
