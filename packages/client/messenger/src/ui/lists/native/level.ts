import { useContext } from "react";
import type { ColorValue } from "react-native";
import {
  resolveSurface,
  SurfaceContext,
  type SurfaceScope,
} from "../../primitives/surfaceContext";
import { useTheme } from "../../theme/useTheme";

/**
 * Which context of the surface ladder a native form sits in (§0 R-1,
 * ui-library.md §5.5): a screen, or a modal (a sheet). It is the kit's
 * `SurfaceContext`: a form inside a sheet (`SheetScreen`, `Sheet`) takes the
 * modal pairs without being told, and `FormScreen level` can still say so.
 */
export type FormLevel = SurfaceScope;

/** The context the form is in: the one the surface around it publishes. */
export function useFormLevel(): FormLevel {
  return useContext(SurfaceContext).scope;
}

/**
 * The form's page and the groups on it, from the surface around the form
 * (`SurfaceContext`), as `Row` takes its fill: a group is the raised step of
 * that surface, lighter than it in light and dark, so a group in a sheet
 * takes the sheet's raised tone.
 */
export function useFormSurface(): { base: ColorValue; raised: ColorValue } {
  const theme = useTheme();
  const container = useContext(SurfaceContext);
  return {
    base: theme.color.surface[container.scope].base,
    raised: resolveSurface(theme, container, "raised", undefined).fill,
  };
}
