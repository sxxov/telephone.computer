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

/** How long a sent field keeps its room before it goes: the timeline's follow of the sent message (`followEnd`) lands within it. */
const SENT_HOLD_MS = 120;

/**
 * The writer of the field's growth: the first target is set at once (a draft that is there as the screen opens is not a field that
 * grows), later ones run on the spatial spring, without overshoot so the rows around settle once, and at once under Reduce Motion
 * and when the whole text goes at once (`whole`: a send; the timeline takes the sent message in that very frame, and a room that
 * also moves under it left the new message under the field).
 */
export function useFieldGrowth(
  field: wr<FieldGrowth>,
): (target: number, whole?: boolean) => void {
  const reduced = useReducedMotion();
  const first = useRef(true);
  return useCallback(
    (target: number, whole = false) => {
      const { grown, moving } = field;
      if (whole && !first.current) {
        // The room goes after the timeline has taken the sent message and followed it to its end: a room that goes in the same frame left
        // the list short of the end, the new message under the field.
        moving.set(false);
        setTimeout(() => grown.set(target), SENT_HOLD_MS);
        return;
      }
      if (first.current || reduced.current === true) {
        moving.set(false);
        first.current = false;
        grown.set(target);
        return;
      }
      moving.set(true);
      grown.set(
        withSpring(
          target,
          { ...physics(MOTION_ROLES.spatial.default), overshootClamping: true },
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
