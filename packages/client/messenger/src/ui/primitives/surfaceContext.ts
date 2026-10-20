import { createContext, useContext } from "react";
import type { ColorValue } from "react-native";
import type { Theme } from "../theme/theme";

/**
 * A step of the surface ladder (ui-library.md §5.5, §0 R-1): `base` is the
 * page (or a sheet's own base), `raised` a group, a card or a bubble, lighter
 * than its container in light and dark, `inset` a quiet fill (a field).
 */
export type SurfaceLevel = "base" | "raised" | "inset";

/**
 * The two contexts with their own pairs: a `screen` and what sits on it, and
 * a `modal` (a sheet, a dialog, a menu) and what sits on it, which lifts a
 * step in dark mode as iOS's elevated colours do.
 */
export type SurfaceScope = "screen" | "modal";

/** The surface a component is drawn on: its context, its level, and its colour. */
export type SurfaceInfo = {
  scope: SurfaceScope;
  /** `scrim` is the dim behind a modal overlay: what it holds is in the modal context. */
  level: SurfaceLevel | "scrim";
  /** Null for the screen's base, which a theme resolves (`useSurface`). */
  fill: ColorValue | null;
};

const SCREEN: SurfaceInfo = { scope: "screen", level: "base", fill: null };

/**
 * Kit only: the surface under a component, published by every `Surface`. An
 * avatar's ring takes its colour (`useSurface().fill`), and a sheet's content
 * reads that it is in the modal context. Outside any `Surface` it is the
 * screen's base.
 */
export const SurfaceContext = createContext<SurfaceInfo>(SCREEN);

/** A surface with its colour resolved. */
type ResolvedSurface = SurfaceInfo & { fill: ColorValue };

/** The surface a component is drawn on, with its colour resolved. */
export function useSurface(theme: r<Theme>): ResolvedSurface {
  const surface = useContext(SurfaceContext);
  return {
    scope: surface.scope,
    level: surface.level,
    fill: surface.fill ?? theme.color.surface.screen.base,
  };
}

/**
 * Where a surface of a level lands inside its container. Each context has
 * explicit pairs (§5.5). `raised` inside something raised steps up once more,
 * to the modal context's raised tone, so it is still lighter in dark mode (in
 * light mode white is the top of the ladder). `context` starts a modal
 * context without a scrim (a sheet at a half detent, a menu).
 */
export function resolveSurface(
  theme: r<Theme>,
  container: r<SurfaceInfo>,
  level: SurfaceLevel | "scrim",
  context: SurfaceScope | undefined,
): ResolvedSurface {
  if (level === "scrim")
    return { scope: "modal", level, fill: theme.color.scrim.modal };
  const nested =
    level === "raised" && container.level === "raised" && context === undefined;
  const scope = nested ? "modal" : (context ?? container.scope);
  return { scope, level, fill: theme.color.surface[scope][level] };
}
