import type { ReactNode } from "react";
import { View } from "react-native";
import { HIDDEN } from "../../primitives/a11y";
import { useSurface } from "../../primitives/surfaceContext";
import type { Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";

/** How far under a pinned field a scrolling list dissolves into the page: one step of the layout scale above the rows' own padding. */
function topFadeHeight(theme: r<Theme>): number {
  return theme.spacing[4];
}

/**
 * Where a list ends under the field above it (UL-61-names-1): the page's own
 * colour, whole at the list's top edge and clear 16 points down, over the first
 * of the content, so a row that scrolls up dissolves into the page before it
 * reaches the edge instead of being cut through by it (the "M" header halved on
 * iOS, a sliver floating on Android). A stack of thin bands, as the bottom
 * action's fade is (`ActionArea`), because iOS colours are dynamic and the
 * vector renderer cannot draw them. The list's own top padding keeps the first
 * row's ink below it at rest. It takes no touches and is hidden from screen readers.
 */
function TopFade() {
  const theme = useTheme();
  const page = useSurface(theme).fill;
  const height = topFadeHeight(theme);
  const band = theme.spacing[0.5];
  const count = Math.floor(height / band);
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{ position: "absolute", left: 0, right: 0, top: 0, height }}
    >
      {Array.from({ length: count }, (_: unknown, index: number) => (
        <View
          key={index}
          style={{
            height: band,
            backgroundColor: page,
            opacity: 1 - (index + 0.5) / count,
          }}
        />
      ))}
    </View>
  );
}

/**
 * The page's colour dissolving under a pinned header (UL-68-KIT-2, Android's sticky letters): whole at the header's
 * bottom edge and clear `topFadeHeight` below it, hanging over the rows that scroll under the header, so no row is
 * cut flat along that edge. In the list's flow it lies over blank room: a row's own ink starts further down.
 */
export function HangingFade() {
  const theme = useTheme();
  const page = useSurface(theme).fill;
  const height = topFadeHeight(theme);
  const band = theme.spacing[0.5];
  const count = Math.floor(height / band);
  return (
    <View
      {...HIDDEN}
      pointerEvents="none"
      style={{ position: "absolute", left: 0, right: 0, top: "100%", height }}
    >
      {Array.from({ length: count }, (_: unknown, index: number) => (
        <View
          key={index}
          style={{
            height: band,
            backgroundColor: page,
            opacity: 1 - (index + 0.5) / count,
          }}
        />
      ))}
    </View>
  );
}

/** A scrolling list with the top fade over its first rows: it fills its room. */
export function TopFaded(props: r<{ children: ReactNode }>) {
  return (
    <View style={{ flex: 1 }}>
      {props.children}
      <TopFade />
    </View>
  );
}
