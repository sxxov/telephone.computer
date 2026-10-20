import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import { useLayout, usePadding } from "./layout";
import {
  resolveSurface,
  SurfaceContext,
  useSurface,
  type SurfaceLevel,
  type SurfaceScope,
} from "./surfaceContext";
import { useControlState } from "./tone";
import type { Layout, Sides, SpaceRole } from "./vocabulary";

export type SurfaceProps = {
  /**
   * A step of the surface ladder, relative to the container it sits in (§0
   * R-1): `base` is the page, `raised` a group or a card, lighter than its
   * container in light and dark, `inset` a quiet fill set apart from both.
   * `scrim` is the dim behind a modal overlay (§0 R-9), and what it holds is
   * in the modal context: kit overlays only.
   */
  level: SurfaceLevel | "scrim";
  /**
   * Starts a context with its own pairs: `modal` for a sheet, a dialog or a
   * menu that has no scrim. By default a surface stays in its container's.
   * Kit overlays only.
   */
  context?: SurfaceScope;
  /** `card` rounds it with the card role; `none` keeps it square, as a page is. */
  shape?: "card" | "none";
  padding?: SpaceRole | Sides;
  layout?: Layout;
  children?: ReactNode;
};

/**
 * A surface of the ladder, drawn from tone alone: no shadow on either
 * platform (§0 R-9). It publishes where it sits (`SurfaceContext`), so a
 * surface inside it resolves one step from it and an avatar's ring takes its
 * colour. In a disabled control a raised or inset fill takes the one
 * disabled fill (DC-30).
 */
export function Surface(props: r<SurfaceProps>) {
  const theme = useTheme();
  const container = useSurface(theme);
  const { disabled } = useControlState();
  const placement = useLayout(props.layout);
  const padding = usePadding(props.padding);
  const surface = resolveSurface(theme, container, props.level, props.context);
  const scrim = props.level === "scrim";
  const shape =
    props.shape ?? (props.level === "base" || scrim ? "none" : "card");
  const fill =
    disabled && (props.level === "raised" || props.level === "inset")
      ? theme.color.state.disabledFill
      : surface.fill;
  return (
    <SurfaceContext value={surface}>
      <View
        style={[
          scrim && StyleSheet.absoluteFill,
          { backgroundColor: fill },
          shape === "card" && {
            borderRadius: theme.radius.card,
            overflow: "hidden",
          },
          padding,
          placement,
        ]}
      >
        {props.children}
      </View>
    </SurfaceContext>
  );
}
