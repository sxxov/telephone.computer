import { createContext, useContext } from "react";
import type { ColorValue } from "react-native";
import { useTheme } from "../theme/useTheme";

/**
 * Which context of the surface ladder a native form sits in (§0 R-1,
 * ui-library.md §5.5): a screen, or a modal (a sheet). `FormScreen` gives it
 * to its sections and rows; until the kit's `SurfaceContext` (UL-10) carries
 * it, a form is on a screen unless its `FormScreen` says otherwise.
 */
export type FormLevel = "screen" | "modal";

export const FormLevelContext = createContext<FormLevel>("screen");

/** The form's page and the groups on it: a group is lighter than its page, in light and dark. */
export function useFormSurface(): { base: ColorValue; raised: ColorValue } {
  const { surface } = useTheme().color;
  const level = useContext(FormLevelContext);
  const ladder = level === "modal" ? surface.modal : surface.screen;
  return { base: ladder.base, raised: ladder.raised };
}
