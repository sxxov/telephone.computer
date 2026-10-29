import { createContext, useCallback, useRef } from "react";
import { withSpring, type SharedValue } from "react-native-reanimated";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";

/**
 * How much taller than one line the composer's field is now, as one value on the UI thread (C150: the composer grows line by line,
 * smoothly), and whether it is moving. The composer writes `grown` on a spring as its lines change; everything that stands over or
 * beside the field reads it and is drawn from it in the same frame: the glass, the page's tone and soft edge behind it, the strip and
 * the notices above it, and the timeline's end room, which the list's scroll view follows 1:1 itself while `moving` (the keyboard
 * controller's own follow clamps to a content size that is a frame stale after a send, and left the new message under the field). The
 * dock provides it; without a dock (the catalogue, a chat still opening) the composer keeps its own and its layout takes the room.
 */
export type FieldGrowth = {
  grown: SharedValue<number>;
  moving: SharedValue<boolean>;
};

export const FieldGrowthContext = createContext<FieldGrowth | null>(null);

/**
 * The writer of the field's growth: the first target is set at once (a draft that is there as the screen opens is not a field that
 * grows), later ones run on the spatial spring, without overshoot so the rows around settle once, and at once under Reduce Motion.
 * When the whole text goes at once (`whole`: a send) the field collapses from the tap on the timeline's glide spring, anchored at its
 * bottom, and the list's scroll view follows it 1:1 with the sent row's glide (one running total, `ChatScrollView`).
 */
export function useFieldGrowth(
  field: wr<FieldGrowth>,
): (target: number, whole?: boolean) => void {
  const reduced = useReducedMotion();
  const first = useRef(true);
  // The target the last call moved to: the same target asked for again (a re-render that told the same lines) starts nothing, so a spring
  // already on its way is never restarted from rest, which stalled it.
  const last = useRef<number | null>(null);
  return useCallback(
    (target: number, whole = false) => {
      const { grown, moving } = field;
      if (last.current === target) return;
      last.current = target;
      if (first.current || reduced.current === true) {
        moving.set(false);
        first.current = false;
        grown.set(target);
        return;
      }
      moving.set(true);
      // A send's collapse runs on the glide spring the timeline's glide runs on (the new row and the list's end move together on it), so
      // the field's top and the list follow one curve and no element moves more than a step of it in a frame; typing moves on the default.
      const role = whole
        ? MOTION_ROLES.spatial.glide
        : MOTION_ROLES.spatial.default;
      grown.set(
        withSpring(
          target,
          { ...physics(role), overshootClamping: true },
          () => {
            "worklet";
            moving.set(false);
          },
        ),
      );
    },
    [field, reduced],
  );
}
