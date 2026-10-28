import {
  AnimatedVisibility,
  Box,
  EnterTransition,
  ExitTransition,
} from "@expo/ui/jetpack-compose";
import { useEffect, useState, type ReactElement } from "react";
import { MOTION_ROLES } from "../../theme/motion";

/** Where the slot's content sits in the room the ink and the words share. */
type Align = "centerStart" | "centerEnd" | "center";

/**
 * How the slot is drawn now: `plain` (the words were there at first paint), `ink` (the words are on their way),
 * `enter` (they arrived: composed hidden for two frames, the ink still whole), `fade` (the words fade in as the ink
 * fades out) and `done` (the ink is gone; the words stay in their own wrapper, so they are never mounted again).
 */
type Phase = "plain" | "ink" | "enter" | "fade" | "done";

/**
 * Android: a slot whose words arrive after first paint (a row's subtitle, value or choice mark) replaces its ink by
 * one cross-fade of about 200 ms in place, never a one-frame cut (T13; SLOTS-2 New 1). Compose has no cross-fade the
 * kit can reach, so both layers are `AnimatedVisibility` in one `Box` that is as big as the larger of them; the ink
 * stays mounted while it fades. A slot that never waited is its words alone, as before.
 */
export function ArrivingSlot(
  props: r<{
    pending: boolean;
    ink: () => ReactElement;
    words: () => ReactElement | null;
    align?: Align;
  }>,
) {
  const [phase, setPhase] = useState<Phase>(props.pending ? "ink" : "plain");
  useEffect(() => {
    if (props.pending) {
      setPhase("ink");
      return undefined;
    }
    if (phase === "plain" || phase === "done") return undefined;
    // The words arrived: two frames hidden (an animation started in the commit that creates its view ends at once), then the fade, then the ink goes.
    const step =
      phase === "ink" || phase === "enter"
        ? setTimeout(() => setPhase("fade"), MOTION_ROLES.loading.nativeStart)
        : setTimeout(
            () => setPhase("done"),
            MOTION_ROLES.loading.reveal + MOTION_ROLES.loading.settle,
          );
    return () => clearTimeout(step);
  }, [props.pending, phase]);
  if (phase === "plain") return props.words();
  const words = props.pending ? null : props.words();
  return (
    <Box contentAlignment={props.align ?? "centerStart"}>
      {phase === "done" ? null : (
        <AnimatedVisibility
          visible={phase === "ink" || phase === "enter"}
          exitTransition={ExitTransition.fadeOut()}
        >
          {props.ink()}
        </AnimatedVisibility>
      )}
      {phase === "ink" || words === null ? null : (
        <AnimatedVisibility
          visible={phase === "fade" || phase === "done"}
          enterTransition={EnterTransition.fadeIn()}
        >
          {words}
        </AnimatedVisibility>
      )}
    </Box>
  );
}
