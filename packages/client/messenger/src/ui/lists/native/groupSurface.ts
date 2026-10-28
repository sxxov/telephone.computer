import { useContext } from "react";
import {
  resolveSurface,
  SurfaceContext,
  type SurfaceInfo,
} from "../../primitives/surfaceContext";
import { useTheme } from "../../theme/useTheme";

/**
 * The surface a native group's row is drawn on: the group's raised step of the surface around the form. An avatar's plate in
 * a row (`plateFill`) is a step lighter than the card it sits on, not than the page; the row hands it this surface as a prop
 * (a context provider inside a hosted view would be one more element in every hosted tree).
 */
export function useGroupSurface(): SurfaceInfo {
  const theme = useTheme();
  return resolveSurface(theme, useContext(SurfaceContext), "raised", undefined);
}
