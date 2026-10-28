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

/**
 * How long the content waits after the screen's first frame: one frame, so the first frame (the skeleton) is
 * committed and its push is on its way before the content's own, longer render starts. The content then mounts while
 * the screen slides in (about 300 ms) instead of after it: a push's animation runs on the platform's UI thread and
 * keeps its frames while the JS thread renders (60 fps recordings, both platforms, UL-70), and a wait for its end
 * (`transitionEnd` arrived 450 to 600 ms after the tap, behind the content it was waiting to start) put the
 * conversation's rows about 500 ms later than they could be.
 */
const FIRST_FRAME_MS = 16;

/** Whether the screen's first frame has been committed, so its content may mount. */
function useFirstFrameDone(timers: r<Timers>): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => timers.after(FIRST_FRAME_MS, () => setDone(true)), [timers]);
  return done;
}

/**
 * The push rule (C145, OWN-6): a tap navigates within 100 ms to the destination's skeleton. The screen's first frame
 * is its `skeleton`, light enough to commit at once, so the native push starts in the frame after the tap and the
 * source never waits pressed while the destination's content mounts; the content takes its place one frame later, while
 * the screen slides in. The skeleton is the screen's own, in the content's final geometry, so nothing moves when it is
 * replaced.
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
    /** The clock the one-frame wait runs on: the system's, and a test's own. */
    timers?: Timers;
  }>,
): ReactElement | null {
  const settled = useFirstFrameDone(props.timers ?? systemTimers);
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
