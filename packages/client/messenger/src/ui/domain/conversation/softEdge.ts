import { scrollEdgeAvailable } from "../../../../modules/scroll-edge";
import { COMPOSER } from "../../theme/composer";
import { useTheme } from "../../theme/useTheme";

/**
 * How far above the composer's glass the system's soft scroll edge reaches (iOS, OWN-2), or 0 where there is none (Android, or a
 * build without the scroll-edge module). The composer's dock draws its container this tall above the glass, and the timeline's
 * end room includes it: the newest message at rest sits wholly above the edge, and only what is scrolled under it softens (T10).
 */
export function useSoftEdge(): number {
  const theme = useTheme();
  return theme.platform === "ios" && scrollEdgeAvailable()
    ? COMPOSER.ios.softAbove
    : 0;
}
