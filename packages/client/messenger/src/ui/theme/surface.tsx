import { createContext, useContext, type ReactNode } from "react";
import type { ColorValue } from "react-native";
import type { Theme } from "./theme";
import { useTheme } from "./useTheme";

/**
 * The page a list sits on (DR-08). `page` is the ordinary page: on Android
 * M3's surface, with segments on surfaceContainer (a first-run page, a flow).
 * `grouped` is Google's Settings look on Android: the page in surfaceContainer
 * and the segments lighter than it, so grey avatars and icon containers read
 * on them (Settings, chat settings). iOS draws its inset grouped lists the
 * same way in both: its grouped background under its cells.
 */
export type ListLook = "page" | "grouped";

const ListLookContext = createContext<ListLook>("page");

/** Gives every list group under it the look of the page it sits on. */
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

/** The colours of a look, for a screen that draws its page itself. */
export function listSurfaceOf(theme: r<Theme>, look: ListLook): ListSurface {
  const { tokens } = theme;
  return look === "grouped"
    ? { look, page: tokens.backgroundGrouped, segment: tokens.cardGrouped }
    : { look, page: tokens.background, segment: tokens.card };
}

/** The colours of the page the list under it sits on (`ListLookProvider`). */
export function useListSurface(): ListSurface {
  const theme = useTheme();
  return listSurfaceOf(theme, useContext(ListLookContext));
}
