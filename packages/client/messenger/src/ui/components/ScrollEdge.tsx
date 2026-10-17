import { View } from "react-native";
import type { ColorRole, Theme } from "../theme/theme";
import { ROLE_TOKEN, TOKENS } from "../theme/tokens";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";

/**
 * The red, green and blue of the colour a role is drawn in. A gradient is a
 * CSS string, which cannot hold a system colour, so a fade reads the colour
 * the system draws for the role (the token's `light` or `dark` value) in the
 * current appearance.
 */
function channelsOf(theme: r<Theme>, role: ColorRole): string {
  const spec = TOKENS[ROLE_TOKEN[role]];
  const value =
    theme.platform === "ios"
      ? spec.ios[theme.scheme]
      : spec.android[theme.scheme];
  const hex = /^#([0-9a-f]{6})$/iu.exec(value);
  if (hex?.[1] !== undefined) {
    const rgb = Number.parseInt(hex[1], 16);
    return [rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff].join(",");
  }
  const rgba = /^rgba\((\d+),(\d+),(\d+),[\d.]+\)$/u.exec(value);
  if (rgba === null) throw new Error(`Not a colour a fade can use: ${value}`);
  return `${rgba[1] ?? "0"},${rgba[2] ?? "0"},${rgba[3] ?? "0"}`;
}

/**
 * A soft fade from the page colour over the edge of scrolled content, so rows
 * run under floating controls and the primary action instead of being cut
 * off. `edge="top"` is stronger, as the design's scrim under the top
 * controls; `edge="bottom"` fades in from clear.
 */
function scrimGradient(channels: string, edge: "top" | "bottom"): string {
  const at = (alpha: number) => `rgba(${channels},${String(alpha)})`;
  if (edge === "top")
    return `linear-gradient(to bottom, ${at(0.94)} 0%, ${at(0.78)} 55%, ${at(0)} 100%)`;
  return `linear-gradient(to bottom, ${at(0)} 0%, ${at(0.7)} 50%, ${at(1)} 100%)`;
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
          channelsOf(theme, props.color ?? "page"),
          props.edge,
        ),
      }}
    />
  );
}
