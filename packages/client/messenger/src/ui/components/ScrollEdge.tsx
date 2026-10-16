import { View } from "react-native";
import { withAlpha } from "../theme/color";
import type { ColorRole } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";

/**
 * A soft fade from the page colour over the edge of scrolled content, so rows
 * run under floating controls and the primary action instead of being cut
 * off. `edge="top"` is stronger, as the design's scrim under the top
 * controls; `edge="bottom"` fades in from clear.
 */
function scrimGradient(color: string, edge: "top" | "bottom"): string {
  const clear = withAlpha(color, 0);
  if (edge === "top")
    return `linear-gradient(to bottom, ${withAlpha(color, 0.94)} 0%, ${withAlpha(color, 0.78)} 55%, ${clear} 100%)`;
  return `linear-gradient(to bottom, ${clear} 0%, ${withAlpha(color, 0.7)} 50%, ${color} 100%)`;
}

export type ScrollEdgeProps = {
  edge: "top" | "bottom";
  height: number;
  /** The colour content fades into: the surface the content scrolls on. */
  color?: ColorRole;
};

/** An overlay: it takes no touches and no screen-reader focus. */
export function ScrollEdge(props: r<ScrollEdgeProps>) {
  const theme = useTheme();
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        [props.edge]: 0,
        height: props.height,
        experimental_backgroundImage: scrimGradient(
          theme.colors[props.color ?? "page"],
          props.edge,
        ),
      }}
    />
  );
}
