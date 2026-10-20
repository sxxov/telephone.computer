import { useContext } from "react";
import type { ColorValue } from "react-native";
import { SurfaceContext } from "../primitives/surfaceContext";
import { useTheme } from "../theme/useTheme";

/**
 * The colour behind an avatar, which its corner marks are ringed in so they
 * read as cut out of it (DC-33: one rule in place of a ring picked per
 * screen). It is the surface the avatar sits on, from SurfaceContext. Outside
 * any kit Surface it is its context's raised level, where avatars sit (rows,
 * groups and cards that do not draw a Surface yet).
 */
export function useRing(): ColorValue {
  const theme = useTheme();
  const surface = useContext(SurfaceContext);
  return surface.fill ?? theme.color.surface[surface.scope].raised;
}
