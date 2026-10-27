import {
  Children,
  createContext,
  isValidElement,
  useContext,
  type ReactNode,
} from "react";
import type { RowLeading } from "../RowContent";

/**
 * The leading column a group's rows share (AD0-74, ui.md 6.8): `wide` when a
 * row leads with an avatar or a Space's icon (the list avatar's width),
 * `symbol` when the widest is a symbol, a tile or a logo (the row tile's
 * width), `none` when no row leads with anything.
 */
export type LeadingColumn = "none" | "symbol" | "wide";

/** The column a group's rows need: the widest of what leads them. */
export function leadingColumnOf(
  group: r<{ children?: ReactNode }>,
): LeadingColumn {
  let column: LeadingColumn = "none";
  for (const child of Children.toArray(group.children)) {
    if (!isValidElement(child)) continue;
    const leading = (child.props as r<{ leading?: RowLeading }>).leading;
    if (leading === undefined) continue;
    if (leading.kind === "avatar" || leading.kind === "space") return "wide";
    column = "symbol";
  }
  return column;
}

/** Kit only: the leading column of the group a row sits in; `none` outside a group. */
export const LeadingColumnContext = createContext<LeadingColumn>("none");

/** The leading column of the row's group, so every title in it starts on one edge. */
export function useLeadingColumn(): LeadingColumn {
  return useContext(LeadingColumnContext);
}
