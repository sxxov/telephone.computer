import { useEffect, useRef, useState, type ReactElement } from "react";
import { Animated, View } from "react-native";
import { MOTION_ROLES } from "../../theme/motion";

/**
 * A region that is already laid out, replacing its placeholder (OWN-6, T13): the content stays where it is and
 * fades in as the placeholder over it fades out, in the same box, with no change of position or size. `Reveal` swaps
 * one for the other in a box of its own; a list's rows and a bar's pills are laid out by their own container, so
 * the screens put the placeholder over the container instead.
 */
export type CoverReveal = {
  /** The placeholder is still drawn: while the content waits, and while it fades out. */
  covering: boolean;
  /** 0 while the content waits, 1 once it has come: the content's opacity, and one minus the placeholder's. */
  progress: Animated.Value;
};

/**
 * How long after the content has arrived the fade starts, in milliseconds: two frames. The views that fade (the rows
 * that mounted, the placeholder over them) are created in the commit that brings the content, and a native-driven
 * animation started in that same commit does not reach views that are not yet on screen: it ran on nothing, and the
 * placeholder gave way to the rows in one frame when it ended (UL-69, the art director's Chats check). Started once
 * they are there it moves them.
 */
const START_AFTER_MS = 34;

/**
 * The state of one region's reveal: `pending` while its data is read. Content that is there at first paint (it came
 * from local data) is drawn at once, with no fade; content that waited fades in over `MOTION_ROLES.loading.reveal`.
 */
export function useCoverReveal(pending: boolean): CoverReveal {
  const waited = useRef(pending);
  const progress = useRef(new Animated.Value(pending ? 0 : 1)).current;
  const [covering, setCovering] = useState(pending);
  useEffect(() => {
    if (pending) {
      waited.current = true;
      // Setting the value ends any fade still running.
      progress.setValue(0);
      setCovering(true);
      return undefined;
    }
    if (!waited.current) return undefined;
    const fade = Animated.timing(progress, {
      toValue: 1,
      duration: MOTION_ROLES.loading.reveal,
      useNativeDriver: true,
    });
    let live = true;
    const timer = setTimeout(() => {
      if (!live) return;
      fade.start((result: r<{ finished: boolean }>) => {
        if (!live || !result.finished) return;
        waited.current = false;
        setCovering(false);
      });
    }, START_AFTER_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pending, progress]);
  return { covering, progress };
}

/** The content's own fade: its opacity follows the reveal, and a region that never waited is drawn as it is. */
export function Arriving(
  props: r<{ progress: Animated.Value; children: ReactElement }>,
): ReactElement {
  return (
    <Animated.View style={{ opacity: props.progress }}>
      {props.children}
    </Animated.View>
  );
}

/**
 * The placeholder over a region, from the top edge of the box it is placed in, as wide as it: it fades out as the
 * content comes in and takes no touch. Placed last in the region's own box it covers the region (the pills); with
 * `hangs` it sits in a zero-height box where a region starts and hangs over what follows (a list's rows, which are
 * later siblings and so draw over it), with nothing measured.
 */
export function Cover(
  props: r<{
    progress: Animated.Value;
    hangs?: boolean;
    children: ReactElement;
  }>,
): ReactElement {
  const cover = (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        opacity: props.progress.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 0],
        }),
      }}
    >
      {props.children}
    </Animated.View>
  );
  return props.hangs === true ? (
    <View style={{ height: 0 }}>{cover}</View>
  ) : (
    cover
  );
}
