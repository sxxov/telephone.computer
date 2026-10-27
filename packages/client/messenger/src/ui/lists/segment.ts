import { createContext, useContext } from "react";
import type { ColorValue } from "react-native";
import {
  resolveSurface,
  SurfaceContext,
  type SurfaceInfo,
} from "../primitives/surfaceContext";
import type { Segment } from "../primitives/vocabulary";
import type { Theme } from "../theme/theme";

/**
 * The one segment model (ui-library.md §7.3): where a row sits in its group.
 * A `ListSection` gives each of its rows its place through this context; a
 * virtualised list passes `segment` to each row itself, as it draws them one
 * at a time.
 */
export const SegmentContext = createContext<Segment | undefined>(undefined);

/** A row's place: its own `segment`, else the one its section gives it. */
export function useSegment(
  own: r<Segment> | undefined,
): r<Segment> | undefined {
  const given = useContext(SegmentContext);
  return own ?? given;
}

/**
 * What a row is drawn on (§0 R-1), from the surface it sits in
 * (`SurfaceContext`): a group's raised step of that surface, lighter than it
 * in light and dark, so a group in a sheet takes the sheet's raised tone. A
 * full-bleed row lies on its surface in a sheet; on a screen it is the iOS
 * chat list's plain page, and on Android the one raised container the chat
 * list sits in.
 */
function rowSurface(
  theme: r<Theme>,
  container: r<SurfaceInfo>,
  grouped: boolean,
): SurfaceInfo {
  if (grouped) return resolveSurface(theme, container, "raised", undefined);
  if (container.scope === "modal")
    return {
      ...container,
      fill: container.fill ?? theme.color.surface.modal.base,
    };
  const { surface } = theme.color;
  return {
    ...container,
    fill: theme.platform === "android" ? surface.screen.raised : surface.plain,
  };
}

/** The surface a row is drawn on, as a row's contents see it: an avatar's badge is cut out of it, not out of the page (`useRing`). */
export function useRowSurface(theme: r<Theme>, grouped: boolean): SurfaceInfo {
  return rowSurface(theme, useContext(SurfaceContext), grouped);
}

/** A row's fill where it is drawn: grouped or full bleed, on the surface around it. */
export function useRowFill(theme: r<Theme>, grouped: boolean): ColorValue {
  return useRowSurface(theme, grouped).fill ?? theme.color.surface.screen.base;
}
