import { useEffect, useState } from "react";
import {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useReducedMotion } from "../../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../../theme/motion";
import { useTheme } from "../../../theme/useTheme";
import { stripLook, type DockRoom } from "../dockRoom";

/** How long the strip takes to go back into the field when no dock moves it (the kit's own pages). */
const EXIT_MS = 160;

/**
 * How the strip comes and goes (OWN-2, T13): it is drawn as a function of the room alone (`stripLook`): it rises out of the field
 * as the room grows, fading in as it clears the field, and goes back into it, fading out, so it never pops in or out. In the
 * conversation the screen's dock owns the room (`DockRoom`: one value that the list, the soft edge and the strip all follow in
 * the frame it is written) and the strip only tells it how much room it takes once its host has laid itself out (`onMeasured`,
 * its height and the gap above the row). On the kit's own pages, with no dock, the strip springs a room of its own. Reduce
 * Motion: a fade.
 */
export function useEmergence(
  leaving: boolean,
  dock: r<DockRoom> | undefined,
  onMeasured: ((room: number) => void) | undefined,
) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const own = {
    room: useSharedValue(0),
    stripRoom: useSharedValue(0),
  };
  const ruled = dock ?? own;
  const [height, setHeight] = useState(0);
  const laid = height > 0;
  const gap = theme.layout.item;
  // Without a dock: the room the strip takes is its own, sprung in once laid out and out as it leaves.
  useEffect(() => {
    if (dock !== undefined) return;
    if (leaving) {
      own.room.value = withTiming(0, { duration: EXIT_MS });
      return;
    }
    if (!laid) return;
    own.stripRoom.value = height + gap;
    own.room.value =
      reduced.current === true
        ? withTiming(height + gap, { duration: MOTION_ROLES.duration.fade })
        : withSpring(height + gap, physics(MOTION_ROLES.spatial.default));
  }, [dock, leaving, laid, height, gap]);
  const still = reduced.current === true;
  // A layout offset, not a transform: a glass host under a transformed view stayed where its spring left it (UL-71-PUSH-6 N5).
  const style = useAnimatedStyle(() =>
    stripLook(ruled.room.value, ruled.stripRoom.value, still),
  );
  return {
    /** The strip's own height, from its host's own layout (never React Native's placeholder before it). */
    measure: (next: number) => {
      setHeight(next);
      onMeasured?.(next + gap);
    },
    style,
  };
}
