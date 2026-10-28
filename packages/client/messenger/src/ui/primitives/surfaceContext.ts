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
 * Whether the container is the iOS plain page in light: the white of the chat
 * list, where nothing is lighter than the page (Android's plain page is the
 * page itself, and in dark the plain page is black).
 */
function onPlainWhite(theme: r<Theme>, container: r<SurfaceInfo>): boolean {
  const { plain, screen } = theme.color.surface;
  return (
    theme.scheme === "light" &&
    plain !== screen.base &&
    container.level === "base" &&
    container.fill === plain
  );
}

/**
 * Where a surface of a level lands inside its container. Each context has
 * explicit pairs (§5.5). `raised` inside something raised steps up once more,
 * to the modal context's raised tone, so it is still lighter in dark mode (in
 * light mode white is the top of the ladder). `context` starts a modal
 * context without a scrim (a sheet at a half detent, a menu). On the plain
 * page in light (the iOS chat list's white) nothing is lighter than the page,
 * so a raised surface there takes the inset tone and still shows as a card
 * (AD0-64); in dark the plain page is black and a raised card reads on it as
 * on the page, with what it holds a step lighter again. Android's plain page
 * is the page, so it never meets this. A card the owner reads as raised in
 * both looks takes `resolveCard`.
 */
export function resolveSurface(
  theme: r<Theme>,
  container: r<SurfaceInfo>,
  level: SurfaceLevel | "scrim",
  context: SurfaceScope | undefined,
): ResolvedSurface {
  if (level === "scrim")
    return { scope: "modal", level, fill: theme.color.scrim.modal };
  const { screen } = theme.color.surface;
  if (
    level === "raised" &&
    context === undefined &&
    onPlainWhite(theme, container)
  )
    return { scope: "screen", level: "inset", fill: screen.inset };
  const nested =
    level === "raised" && container.level === "raised" && context === undefined;
  const scope = nested ? "modal" : (context ?? container.scope);
  return { scope, level, fill: theme.color.surface[scope][level] };
}

/**
 * The surface of a card the owner reads as raised, in light and in dark (T14):
 * a plan, a choice. It is `resolveSurface`'s raised step, except on the iOS
 * plain page in light, where that step is the inset grey, darker than the page
 * in light and lighter in dark, so the card read as sunk in one look and raised
 * in the other. Nothing is lighter than the plain page's white, so the card
 * takes the page tone there: the grouped page's grey, the step iOS itself gives
 * a card on white and the lightest of the ladder that still shows as a card.
 * What the card holds resolves from it as from any raised surface.
 */
export function resolveCard(
  theme: r<Theme>,
  container: r<SurfaceInfo>,
): ResolvedSurface {
  if (onPlainWhite(theme, container))
    return {
      scope: "screen",
      level: "raised",
      fill: theme.color.surface.screen.base,
    };
  return resolveSurface(theme, container, "raised", undefined);
}
