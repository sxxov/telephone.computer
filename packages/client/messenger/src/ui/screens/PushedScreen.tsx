import { useNavigation } from "expo-router";
import { useEffect, useState, type ReactElement } from "react";
import { View } from "react-native";
import { systemTimers, type Timers } from "../../timers";
import { useTheme } from "../theme/useTheme";
import { pageColor } from "./surfaces";

/**
 * The tone a pushed page draws from its first frame, before its content mounts: the page tone of a screen, or the
 * conversation's canvas (the destination's own page, which is lighter or darker than a screen's).
 */
type PushedTone = "page" | "conversation";

/** The stack's event a screen's transition ends with, as far as the push rule reads it. */
type Transitions = {
  addListener: (
    type: "transitionEnd",
    listener: (event: r<{ data?: { closing?: boolean } }>) => void,
  ) => () => void;
};

/**
 * How long a screen that mounted without a push (a cold start, a replaced route, a restored one) waits for a
 * `transitionEnd` that never comes: a push's own animation takes about 350 ms on both platforms.
 */
const NO_PUSH_MS = 450;

/**
 * Whether the push that mounted this screen has ended, or none was coming. A screen with heavy content draws its own
 * skeleton until then (`PushedScreen`).
 */
function usePushSettled(timers: r<Timers>): boolean {
  const navigation = useNavigation<Transitions>();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const done = () => setSettled(true);
    const stop = timers.after(NO_PUSH_MS, done);
    const off = navigation.addListener("transitionEnd", (event) => {
      if (event.data?.closing !== true) done();
    });
    return () => {
      stop();
      off();
    };
  }, [navigation, timers]);
  return settled;
}

/**
 * The push rule (C145, OWN-6): a tap navigates within 100 ms to the destination's skeleton. The screen's first frame
 * is its `skeleton`, light enough to commit at once, so the native push starts in the frame after the tap and the
 * source never waits pressed while the destination's content mounts; the content takes its place once the push has
 * ended. The skeleton is the screen's own, in the content's final geometry, so nothing moves when it is replaced.
 */
export function PushedScreen(
  props: r<{
    skeleton: ReactElement | null;
    /**
     * The destination's own tone, drawn from the first frame whenever the screen has no skeleton of its own to draw
     * it with: the page flashes no other tone before the destination's (OWN-6, the push rule). `page` by default.
     */
    tone?: PushedTone;
    children: ReactElement;
    /** The clock the wait for a push that is not coming runs on: the system's, and a test's own. */
    timers?: Timers;
  }>,
): ReactElement | null {
  const settled = usePushSettled(props.timers ?? systemTimers);
  const theme = useTheme();
  if (settled) return props.children;
  // A screen with no skeleton of its own yet still draws its destination's tone from the first frame (never the route's
  // default white, which the screen then replaced in one frame).
  const tone =
    props.tone === "conversation"
      ? theme.color.surface.conversation.canvas
      : pageColor(theme, "page");
  return props.skeleton ?? <View style={{ flex: 1, backgroundColor: tone }} />;
}
