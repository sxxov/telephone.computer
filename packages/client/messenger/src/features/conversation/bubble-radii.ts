import type { Radii } from "../../ui/theme/scale";
import { useTheme } from "../../ui/theme/useTheme";

/** The platform's bubble corners, outside and where a bubble touches its neighbour, for `bubbleView`. */
export function useBubbleRadii(): r<Pick<Radii, "bubble" | "bubbleJoined">> {
  const { radius } = useTheme();
  return { bubble: radius.bubble, bubbleJoined: radius.bubbleJoined };
}
