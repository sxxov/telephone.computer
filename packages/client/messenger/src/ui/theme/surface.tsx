import { createContext, useContext, type ReactNode } from "react";
import type { ColorValue } from "react-native";
import type { Theme } from "./theme";
import { useTheme } from "./useTheme";

/**
 * @deprecated The page a list sits on (DR-08), kept until UL-30 so every
 * screen builds. Theme v2 has one surface ladder (ui-library.md §5.5, §0
 * R-1): a list's segments are raised on its page, lighter than it in light
 * and dark, so `page` and `grouped` are the same colours. The kit's Surface
 * (UL-10) takes the ladder's context instead.
 */
export type ListLook = "page" | "grouped";

const ListLookContext = createContext<ListLook>("page");

/** @deprecated Gives every list group under it the look of the page it sits on. */
export function ListLookProvider(
  props: r<{ look: ListLook; children: ReactNode }>,
) {
  return <ListLookContext value={props.look}>{props.children}</ListLookContext>;
}

/** The colours of a list's page and of its segments. */
export type ListSurface = {
  look: ListLook;
  page: ColorValue;
  segment: ColorValue;
};

/**
 * @deprecated The colours of a look: the screen's base and its raised segments.
 * @public Search no longer reads it (UL-22); the ladder test does, until UL-30 removes it.
 */
export function listSurfaceOf(theme: r<Theme>, look: ListLook): ListSurface {
  const { screen } = theme.color.surface;
  return { look, page: screen.base, segment: screen.raised };
}

/** @deprecated The colours of the page the list under it sits on (`ListLookProvider`). */
export function useListSurface(): ListSurface {
  const theme = useTheme();
  return listSurfaceOf(theme, useContext(ListLookContext));
}
