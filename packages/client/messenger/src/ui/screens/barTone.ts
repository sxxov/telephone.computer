import { useContext } from "react";
import type { ColorValue } from "react-native";
import { SurfaceContext } from "../primitives/surfaceContext";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";

/**
 * The tone an Android top app bar takes while content is under it (AD5-4), so the edge where content is cut is the
 * bar's own and never an invisible one, as M3's bars step from surface to surfaceContainer. In light it is one
 * container step above the page's own (`surfaceContainerHigh` over the page's surfaceContainer). In dark it is one
 * notch above the cards that sit on the page (the sheets' raised grey over the cards' raised grey): the field's inset
 * grey is too heavy there, the brightest surface on the screen (the art director's check). A sheet's page takes the
 * sheet's own step in light, and in dark the step past its groups. Any bar over scrolling content takes it, not only a large-title page's: the header stack
 * reads it for its bar, and a screen with a bar of its own (the conversation's) reads it through `useScrolledBarTone`.
 */
function scrolledBarTone(
  theme: r<Theme>,
  scope: "screen" | "modal",
): ColorValue {
  const { surface } = theme.color;
  // In dark a sheet's groups are already the raised grey, so a sheet page's bar goes one step past them (never equal).
  if (theme.scheme === "dark")
    return scope === "modal" ? surface.screen.inset : surface.modal.raised;
  return scope === "modal" ? surface.modal.inset : surface.screen.inset;
}

/**
 * The scrolled tone of the bar of the page this is drawn in (its surface context decides whether the page is a
 * screen's or a sheet's). The bar wears it while content is under it and the page's own tone otherwise.
 */
export function useScrolledBarTone(): ColorValue {
  const scope = useContext(SurfaceContext).scope;
  return scrolledBarTone(useTheme(), scope);
}
