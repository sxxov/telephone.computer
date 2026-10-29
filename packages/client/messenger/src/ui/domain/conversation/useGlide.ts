import { useEffect, useRef } from "react";
import {
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { MOTION_ROLES, physics } from "../../theme/motion";
import type { TimelineAnchor } from "./timelineTypes";

/**
 * The send's glide (C150): the growth the new row makes at the list's end, as a value that springs to its total on the UI thread
 * (`ChatScrollView` moves the offset by each frame's change), so the whole list rises with the row on one spring and no row moves in
 * one frame. `busy` is true until the spring ends. The anchor hands it the growth (`glideWith`); with Reduce Motion it arrives at once.
 */
export function useGlide(
  anchor: TimelineAnchor,
  reduced: r<{ current: boolean | null }>,
): { value: SharedValue<number>; busy: SharedValue<boolean> } {
  const value = useSharedValue(0);
  const busy = useSharedValue(false);
  const total = useRef(0);
  useEffect(() => {
    anchor.glideWith?.((by: number) => {
      total.current += by;
      if (reduced.current === true) {
        value.value = total.current;
        return;
      }
      busy.value = true;
      value.value = withSpring(
        total.current,
        { ...physics(MOTION_ROLES.spatial.glide), overshootClamping: true },
        (finished?: boolean) => {
          "worklet";
          if (finished === true) busy.value = false;
        },
      );
    });
    return () => anchor.glideWith?.(null);
  }, [anchor, value, busy, reduced]);
  return { value, busy };
}
