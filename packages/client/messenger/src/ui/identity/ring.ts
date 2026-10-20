import type { ColorValue } from "react-native";
import { useTheme } from "../theme/useTheme";

/**
 * The colour behind an avatar, which its corner marks are ringed in so they
 * read as cut out of it (DC-33: one rule in place of a ring picked per
 * screen). It is the surface the avatar sits on, from SurfaceContext; until
 * UL-10's context lands it is the screen's raised level, where avatars sit
 * (rows, groups and cards), and the merge reads the context here.
 */
export function useRing(): ColorValue {
  return useTheme().color.surface.screen.raised;
}
