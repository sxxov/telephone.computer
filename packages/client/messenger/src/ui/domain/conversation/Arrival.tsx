import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { MOTION_ROLES } from "../../theme/motion";
import { systemTimers, type Timers } from "../../../timers";

type ArrivalProps = {
  /** What the list shows has arrived whole: its first page and everything its first paint needs. */
  ready: boolean;
  /** The list's rows are mounted, so the list can be shown without an empty frame (FlashList's first layout is complete). */
  drawn: boolean;
  /** The placeholder, drawn in the list's final geometry (`MessageListSkeleton`). */
  skeleton: ReactNode;
  /** The list itself: mounted from the first frame, so it is laid out when it is shown. */
  children: ReactNode;
  /**
   * How long after the screen opened the list-wide skeleton may appear: the local page is usually there inside 100 ms,
   * and a skeleton that flashed for 50 ms would be a jump of its own. A list that is ready when it mounts (a chat opened
   * again: its page and listing are in hand) draws at once and never shows one.
   */
  skeletonAfter: number;
  /** When the screen opened, on the timers' clock; the wait for the skeleton counts from there. Left out: from the mount. */
  openedAt?: number;
  /** The clock the skeleton's delay runs on: the system's, and a test's own. */
  timers?: Timers;
};

/**
 * Where the reveal is, from the skeleton to the list: the skeleton leaves over the first half, the list arrives over the
 * second, as one animation on the native driver, so the one frame where both are at zero is a single frame and never a
 * wait on this thread between two animations (OWN-6, T13: a hold of two blank frames came from starting the second
 * animation from the first one's callback).
 */
const MIDDLE = 0.5;

/** How long, after the list's rows are mounted, they are given to be drawn before the reveal starts: one 60 fps frame. */
const PAINT_MS = 16;

type Phase = "done" | "waiting" | "skeleton" | "revealing";

/**
 * Where an arrival stands (`Arrival`): its phase, and the two values that carry it, on the native driver: the skeleton's
 * fade-in (0 to 1) and the reveal (0, the skeleton, to 1, the list).
 */
function useArrival(props: r<ArrivalProps>) {
  const timers = props.timers ?? systemTimers;
  const opened = useRef(props.openedAt ?? timers.now());
  // A screen that mounts this after its wait is over (the opening frame handing over to the conversation) carries the
  // fade on from where the one it replaces had got.
  const [from] = useState(() =>
    props.ready
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            (timers.now() - opened.current - props.skeletonAfter) /
              MOTION_ROLES.loading.reveal,
          ),
        ),
  );
  const late =
    !props.ready && timers.now() - opened.current >= props.skeletonAfter;
  const [phase, setPhase] = useState<Phase>(
    props.ready ? "done" : late ? "skeleton" : "waiting",
  );
  const entered = useRef(new Animated.Value(from));
  const reveal = useRef(new Animated.Value(props.ready ? 1 : 0));
  useEffect(() => {
    if (phase !== "skeleton" || from >= 1) return;
    Animated.timing(entered.current, {
      toValue: 1,
      duration: MOTION_ROLES.loading.reveal * (1 - from),
      useNativeDriver: true,
    }).start();
  }, []);
  // The skeleton appears once the screen has been open `skeletonAfter`.
  useEffect(() => {
    if (props.ready || phase !== "waiting") return;
    const left = Math.max(
      0,
      props.skeletonAfter - (timers.now() - opened.current),
    );
    return timers.after(left, () => {
      setPhase("skeleton");
      Animated.timing(entered.current, {
        toValue: 1,
        duration: MOTION_ROLES.loading.reveal,
        useNativeDriver: true,
      }).start();
    });
  }, [props.ready, phase, timers, props.skeletonAfter]);
  // The reveal starts a frame after the list's rows are mounted, so they are drawn when it shows them.
  const arrive = props.ready && props.drawn;
  useEffect(() => {
    if (!arrive || phase === "done" || phase === "revealing") return;
    return timers.after(PAINT_MS, () => {
      const seen = phase === "skeleton";
      entered.current.stopAnimation();
      // No skeleton was ever shown: only the list's half of the fade is left to play.
      if (!seen) reveal.current.setValue(MIDDLE);
      setPhase("revealing");
      Animated.timing(reveal.current, {
        toValue: 1,
        duration: MOTION_ROLES.loading.reveal,
        useNativeDriver: true,
      }).start(() => setPhase("done"));
    });
  }, [arrive, phase, timers]);
  return { phase, entered: entered.current, reveal: reveal.current };
}

/**
 * A list arriving (OWN-6, T13): the list is mounted at once so it is laid out and measured while it waits.
 * - Ready at the first frame (a chat opened again): the list is drawn at once; no skeleton, no fade.
 * - Not ready: the canvas shows nothing for the first moments, the skeleton fades in once `skeletonAfter` has passed since
 *   the screen opened, and when the list is ready and its rows are drawn the skeleton leaves and the list arrives in one
 *   fade-through (`MIDDLE`): no frame carries both layouts, and the empty one is a single frame.
 */
export function Arrival(props: r<ArrivalProps>) {
  const { phase, entered, reveal } = useArrival(props);
  const skeletonOpacity = useMemo(
    () =>
      Animated.multiply(
        entered,
        reveal.interpolate({
          inputRange: [0, MIDDLE],
          outputRange: [1, 0],
          extrapolate: "clamp",
        }),
      ),
    [entered, reveal],
  );
  const listOpacity = useMemo(
    () =>
      reveal.interpolate({
        inputRange: [MIDDLE, 1],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
    [reveal],
  );
  return (
    <View style={{ flex: 1 }}>
      <Animated.View
        pointerEvents={props.ready ? "auto" : "none"}
        accessibilityElementsHidden={!props.ready}
        importantForAccessibility={props.ready ? "auto" : "no-hide-descendants"}
        style={{ flex: 1, opacity: phase === "done" ? 1 : listOpacity }}
      >
        {props.children}
      </Animated.View>
      {phase === "done" || phase === "waiting" ? null : (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: skeletonOpacity }]}
        >
          {props.skeleton}
        </Animated.View>
      )}
    </View>
  );
}
