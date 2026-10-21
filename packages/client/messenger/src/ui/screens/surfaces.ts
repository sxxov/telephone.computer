import type { ColorValue } from "react-native";
import type { SurfaceInfo } from "../primitives/surfaceContext";
import type { Theme } from "../theme/theme";

/**
 * What a template's page is (§0 R-1, RFC §5.5): `plain`, the iOS chat
 * list's white or black page with nothing raised under its rows (on Android
 * the page, with the rows in one raised container, RFC §11); `page`, the
 * page tone under raised groups; `modal`, a sheet's own base.
 */
type PageSurface = "plain" | "page" | "modal";

/** The page's colour, a role of the ladder. */
export function pageColor(theme: r<Theme>, surface: PageSurface): ColorValue {
  const { color } = theme;
  if (surface === "modal") return color.surface.modal.base;
  return surface === "plain" ? color.surface.plain : color.surface.screen.base;
}

/** The surface the page publishes to what it holds (`SurfaceContext`): its context, at its base. */
export function pageSurface(
  theme: r<Theme>,
  surface: PageSurface,
): SurfaceInfo {
  return {
    scope: surface === "modal" ? "modal" : "screen",
    level: "base",
    fill: pageColor(theme, surface),
  };
}
