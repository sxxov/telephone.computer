import { HIT_TARGET } from "../theme/scale";

/**
 * The touch area a control needs to reach the 44 pt minimum: the missing
 * points on each side. A side not given, or already big enough, gets none.
 */
export function hitSlopFor(size: r<{ width?: number; height?: number }>) {
  const missing = (side: number | undefined): number =>
    side === undefined ? 0 : Math.max(0, Math.ceil((HIT_TARGET - side) / 2));
  const horizontal = missing(size.width);
  const vertical = missing(size.height);
  return {
    top: vertical,
    bottom: vertical,
    left: horizontal,
    right: horizontal,
  };
}
