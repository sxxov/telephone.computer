import type { Rect } from "../../ui/components/popoverPlacement";
import { HIT_TARGET } from "../../ui/theme/scale";

/**
 * Where the attach button is, from the composer's box: the button is the
 * 44 pt circle at its bottom-left corner, under whatever notices and chips
 * stack above the row. The attach menu points at it.
 */
export function attachButtonRect(composer: r<Rect> | null): Rect | null {
  if (composer === null) return null;
  return {
    x: composer.x,
    y: composer.y + composer.height - HIT_TARGET,
    width: HIT_TARGET,
    height: HIT_TARGET,
  };
}
