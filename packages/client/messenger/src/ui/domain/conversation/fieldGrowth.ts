import { createContext, useCallback, useRef } from "react";
import { withSpring, type SharedValue } from "react-native-reanimated";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";

/**
 * How much taller than one line the composer's field is now, as one value on the UI thread (C150: the composer grows line by line,
 * smoothly). The composer writes it on a spring as its lines change; everything that stands over or beside the field reads it and is
 * drawn from it in the same frame: the glass, the page's tone and soft edge behind it, the strip and the notices above it, and the
 * timeline's end room. The dock provides it; without a dock (the catalogue, a chat still opening) the composer keeps its own and its
 * layout takes the room itself.
 */
export const FieldGrowthContext = createContext<SharedValue<number> | null>(
  null,
);

/**
 * The writer of the field's growth: the first target is set at once (a draft that is there as the screen opens is not a field that
 * grows), later ones run on the spatial spring, without overshoot so the rows around settle once, and at once under Reduce Motion.
 */
export function useFieldGrowth(
  grown: wr<SharedValue<number>>,
): (target: number) => void {
  const reduced = useReducedMotion();
  const first = useRef(true);
  return useCallback(
    (target: number) => {
      if (first.current || reduced.current === true) {
        first.current = false;
        grown.set(target);
        return;
      }
      grown.set(
        withSpring(target, {
          ...physics(MOTION_ROLES.spatial.default),
          overshootClamping: true,
        }),
      );
    },
    [grown, reduced],
  );
}
