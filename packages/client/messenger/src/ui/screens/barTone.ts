import { useContext } from "react";
import type { ColorValue } from "react-native";
import { SurfaceContext } from "../primitives/surfaceContext";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/**
 * The tone an Android top app bar takes while content is under it (AD5-4), so the edge where content is cut is the
 * bar's own and never an invisible one, as M3's bars step from surface to surfaceContainer. It is one step lighter
 * than the page it sits on, in light and in dark (OWN-8, T14: raised is lighter; light's was a step darker): the
 * theme's `surface.bar` roles, a screen's page and a sheet's. A screen with a bar of its own reads them through
 * `useScrolledBarTone`; the conversation's canvas has its own (`surface.bar.conversation`).
 */
function scrolledBarTone(
  theme: r<Theme>,
  scope: "screen" | "modal",
): ColorValue {
  const { bar } = theme.color.surface;
  return scope === "modal" ? bar.modal : bar.screen;
}

/**
 * The scrolled tone of the bar of the page this is drawn in (its surface context decides whether the page is a
 * screen's or a sheet's). The bar wears it while content is under it and the page's own tone otherwise.
 */
export function useScrolledBarTone(): ColorValue {
  const scope = useContext(SurfaceContext).scope;
  return scrolledBarTone(useTheme(), scope);
}
