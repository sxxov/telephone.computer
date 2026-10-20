import { useWindowDimensions } from "react-native";
import type { Layout as Placement } from "../components/layout";
import { screenMargin } from "../theme/layout";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import type { Layout, Sides, SpaceRole } from "./vocabulary";

/** The points (or dp) a space role stands for on this platform at this window width. */
export function spaceOf(
  theme: r<Theme>,
  role: SpaceRole | undefined,
  windowWidth: number,
): number | undefined {
  switch (role) {
    case undefined:
      return undefined;
    case "none":
      return 0;
    case "item":
      return theme.layout.item;
    case "section":
      return theme.layout.section;
    case "actionArea":
      return theme.layout.actionArea;
    case "screenMargin":
      return screenMargin(theme.layout.screenMargins, windowWidth).list;
  }
}

/** The four sides of a role, or of a role per side. */
function sidesOf(space: SpaceRole | r<Sides> | undefined): r<{
  top?: SpaceRole;
  bottom?: SpaceRole;
  start?: SpaceRole;
  end?: SpaceRole;
}> {
  if (space === undefined) return {};
  if (typeof space === "string")
    return { top: space, bottom: space, start: space, end: space };
  const top = space.top ?? space.vertical;
  const bottom = space.bottom ?? space.vertical;
  const side = space.horizontal;
  return {
    ...(top === undefined ? {} : { top }),
    ...(bottom === undefined ? {} : { bottom }),
    ...(side === undefined ? {} : { start: side, end: side }),
  };
}

const ALIGN = {
  start: "flex-start",
  center: "center",
  end: "flex-end",
  stretch: "stretch",
} as const;

/**
 * A layout's roles in points, as today's components take their placement
 * (`components/layout.ts`), so a facade can pass it straight on.
 */
export function useLayout(layout: r<Layout> | undefined): Placement {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  if (layout === undefined) return {};
  const sides = sidesOf(layout.margin);
  const at = (role: SpaceRole | undefined) => spaceOf(theme, role, width);
  const placement: Placement = {};
  const top = at(sides.top);
  const bottom = at(sides.bottom);
  const left = at(sides.start);
  const right = at(sides.end);
  if (top !== undefined) placement.marginTop = top;
  if (bottom !== undefined) placement.marginBottom = bottom;
  if (left !== undefined) placement.marginLeft = left;
  if (right !== undefined) placement.marginRight = right;
  if (layout.flex === "fill") placement.flex = 1;
  if (layout.align !== undefined) placement.alignSelf = ALIGN[layout.align];
  return placement;
}

/** A role per side as padding, for a container. */
export function usePadding(padding: SpaceRole | r<Sides> | undefined): r<{
  paddingTop?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingRight?: number;
}> {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const sides = sidesOf(padding);
  const at = (role: SpaceRole | undefined) => spaceOf(theme, role, width);
  const top = at(sides.top);
  const bottom = at(sides.bottom);
  const left = at(sides.start);
  const right = at(sides.end);
  return {
    ...(top === undefined ? {} : { paddingTop: top }),
    ...(bottom === undefined ? {} : { paddingBottom: bottom }),
    ...(left === undefined ? {} : { paddingLeft: left }),
    ...(right === undefined ? {} : { paddingRight: right }),
  };
}
