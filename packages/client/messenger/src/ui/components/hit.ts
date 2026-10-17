import type { Theme } from "../theme/theme";

/**
 * The touch area a control needs to reach the platform's minimum (44 pt on
 * iOS, 48 dp on Android, from the theme): the missing points on each side. A
 * side not given, or already big enough, gets none.
 */
export function hitSlopFor(
  theme: r<Pick<Theme, "size">>,
  size: r<{ width?: number; height?: number }>,
) {
  const missing = (side: number | undefined): number =>
    side === undefined
      ? 0
      : Math.max(0, Math.ceil((theme.size.hit - side) / 2));
  const horizontal = missing(size.width);
  const vertical = missing(size.height);
  return {
    top: vertical,
    bottom: vertical,
    left: horizontal,
    right: horizontal,
  };
}
