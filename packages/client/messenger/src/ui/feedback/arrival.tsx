import { Animation, animation, opacity } from "@expo/ui/swift-ui/modifiers";
import { useEffect, useRef, useState } from "react";
import { Animated, View } from "react-native";
import type { ReactNode } from "react";
import { MOTION_ROLES, seconds } from "../theme/motion";
import { useReducedMotionNow } from "./motionPreference";

/**
 * iOS: how a SwiftUI view animates what changes inside it when `value` changes
 * (the animation modifier takes the change of its value, so the view's
 * content changes in the same commit as the value). Never a one-frame cut
 * (T13): a slot's words replacing its placeholder cross-fade over
 * `loading.reveal`, and a row, section or pill that changes the room it takes
 * grows on one short spring (`duration.insert`).
 */

/** How a slot is drawn: `plain` (its words were there at first paint), `ink` (they are on their way), `fade` (they arrived: the words fade in as the ink fades out) and `done` (the ink is gone). */
type Phase = "plain" | "ink" | "fade" | "done";

/** What a SwiftUI slot draws for its arrival (`useArrival`). */
export type Arrival = {
  /** The slot never waited: its words alone, with no wrapper and no modifier. */
  plain: boolean;
  /** The ink is still drawn (waiting, and while it fades out over the words). */
  inked: boolean;
  /** The words are shown (SwiftUI fades them in when this becomes true). */
  shown: boolean;
  /** The ink's opacity: 1 until the words arrive, then 0 over `loading.reveal`. */
  fade: Animated.Value;
};

/**
 * A slot's ink giving way to its words, in place, by one cross-fade of about 200 ms, never a one-frame cut (T13;
 * SLOTS-2 New 1). SwiftUI cannot cross-fade a hosted view it removes, so both layers stay drawn while they swap: the
 * words (laid out unseen while the ink stands, so the slot has its final size) fade in by an animated property of their
 * own (`wordsFade`), and the hosted ink fades out as a React Native view (`ArrivalInk`) before it is taken away. A slot
 * whose words were there at first paint is drawn plain.
 */
export function useArrival(pending: boolean): Arrival {
  const [phase, setPhase] = useState<Phase>(pending ? "ink" : "plain");
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (pending) {
      fade.setValue(1);
      setPhase("ink");
      return undefined;
    }
    if (phase === "plain" || phase === "done") return undefined;
    if (phase === "ink") {
      // The words are drawn (hidden) by now: show them, and fade the ink out.
      setPhase("fade");
      return undefined;
    }
    Animated.timing(fade, {
      toValue: 0,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    }).start();
    const timer = setTimeout(
      () => setPhase("done"),
      MOTION_ROLES.loading.reveal + MOTION_ROLES.loading.settle,
    );
    return () => clearTimeout(timer);
  }, [pending, phase, fade]);
  return {
    plain: phase === "plain",
    inked: phase === "ink" || phase === "fade",
    shown: phase === "plain" || phase === "fade" || phase === "done",
    fade,
  };
}

/** The words' modifiers: none for a plain slot; else hidden while the ink stands, and fading in over `reveal` when they arrive. */
export function wordsFade(arrival: r<Pick<Arrival, "plain" | "shown">>) {
  if (arrival.plain) return [];
  return [
    opacity(arrival.shown ? 1 : 0),
    animation(
      Animation.smooth({ duration: seconds(MOTION_ROLES.loading.reveal) }),
      arrival.shown ? 1 : 0,
    ),
  ];
}

/** The hosted ink of a slot, fading out as its words arrive. */
export function ArrivalInk(
  props: r<{ fade: Animated.Value; children: ReactNode }>,
) {
  return (
    <Animated.View style={{ opacity: props.fade }}>
      <View>{props.children}</View>
    </Animated.View>
  );
}

/** Room that changes (a row count, a pill's count slot): one short spring, at once under Reduce Motion. */
export function useInsertSpring(value: number) {
  const reduced = useReducedMotionNow();
  return reduced === true
    ? []
    : [
        animation(
          Animation.smooth({ duration: seconds(MOTION_ROLES.duration.insert) }),
          value,
        ),
      ];
}
