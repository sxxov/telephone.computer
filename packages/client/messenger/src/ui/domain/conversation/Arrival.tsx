import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { MOTION_ROLES } from "../../theme/motion";
import { systemTimers, type Timers } from "../../../timers";

/** How long the placeholders take to fade out before the list fades in: under half of the cross-fade the convention gives a swap (`reveal`). */
const LEAVE_MS = 80;

type ArrivalProps = {
  /** What the list shows has arrived whole: its first page and everything its first paint needs. */
  ready: boolean;
  /** The placeholder, drawn in the list's final geometry (`MessageListSkeleton`). */
  skeleton: ReactNode;
  /** The list itself: mounted from the first frame, so it is laid out when it is shown. */
  children: ReactNode;
  /**
   * How long the canvas shows nothing before the skeleton fades in: the local page is usually there inside 100 ms, and a
   * skeleton that flashed for 50 ms would be a jump of its own. 0 draws the skeleton at once, from the first frame: a
   * screen that has already shown it (the opening conversation, `ConversationOpening`) never fades it in twice.
   */
  skeletonAfter: number;
  /** The clock the skeleton's delay runs on: the system's, and a test's own. */
  timers?: Timers;
};

/**
 * A list arriving (OWN-6, T13): the list is mounted at once, hidden, so it is laid out and measured while it waits.
 * Until `ready` the canvas shows nothing for the first moments (the local page is usually there inside 100 ms, and a
 * skeleton that flashed for 50 ms would be a jump of its own), then the skeleton fades in; when the list is ready it
 * fades in once the skeleton has faded out: one replacement, no frame carries both layouts.
 * A list that is ready at first paint is drawn at once.
 */
export function Arrival(props: r<ArrivalProps>) {
  const timers = props.timers ?? systemTimers;
  const content = useRef(new Animated.Value(props.ready ? 1 : 0));
  const atOnce = props.skeletonAfter === 0;
  const skeleton = useRef(new Animated.Value(atOnce ? 1 : 0));
  const [phase, setPhase] = useState<"waiting" | "skeleton" | "done">(
    props.ready ? "done" : atOnce ? "skeleton" : "waiting",
  );
  // The skeleton appears once the wait has lasted `skeletonAfter`.
  useEffect(() => {
    if (props.ready || phase !== "waiting") return;
    return timers.after(props.skeletonAfter, () => {
      setPhase("skeleton");
      Animated.timing(skeleton.current, {
        toValue: 1,
        duration: MOTION_ROLES.loading.reveal,
        useNativeDriver: true,
      }).start();
    });
  }, [props.ready, phase, timers, props.skeletonAfter]);
  useEffect(() => {
    if (!props.ready || phase === "done") return;
    skeleton.current.stopAnimation();
    // The placeholders go before the list comes: the two layouts are never in one frame (the placeholders are a pattern, not this chat's geometry).
    Animated.sequence([
      Animated.timing(skeleton.current, {
        toValue: 0,
        duration: LEAVE_MS,
        useNativeDriver: true,
      }),
      Animated.timing(content.current, {
        toValue: 1,
        duration: MOTION_ROLES.loading.reveal - LEAVE_MS,
        useNativeDriver: true,
      }),
    ]).start(() => setPhase("done"));
  }, [props.ready, phase]);
  return (
    <View style={{ flex: 1 }}>
      <Animated.View
        pointerEvents={props.ready ? "auto" : "none"}
        accessibilityElementsHidden={!props.ready}
        importantForAccessibility={props.ready ? "auto" : "no-hide-descendants"}
        style={{ flex: 1, opacity: content.current }}
      >
        {props.children}
      </Animated.View>
      {phase === "done" ? null : (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: skeleton.current }]}
        >
          {props.skeleton}
        </Animated.View>
      )}
    </View>
  );
}
