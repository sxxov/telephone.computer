import { Column, DropdownMenu } from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  dropShadow,
  padding,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import type { ReactNode } from "react";
import {
  LEVEL_2_SHADOWS,
  MENU,
  menuItemCorners,
  type Segment,
} from "../theme/expressive";
import type { Theme } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { androidColor } from "./nativeModifiers";

/**
 * Android's menus in M3 Expressive (ui.md 1.10): Compose's `DropdownMenu`
 * places the menu at its button and animates it, but draws the older extra
 * small container, so it is asked for no container and no shadow of its own
 * (`EXPRESSIVE_MENU`) and the kit draws M3 Expressive's inside it
 * (`ExpressiveMenuItems`): surfaceContainerLow with the large corners, the
 * group's 4 dp padding and the level 2 shadow, around items shaped by
 * `expressiveItem`.
 */

/** What every kit menu passes Compose's `DropdownMenu`: its own container and shadow are left out. */
export const EXPRESSIVE_MENU = {
  color: "transparent",
  shadowElevation: 0,
} as const;

/**
 * The room around the container inside the menu's popup window, which clips
 * what is drawn past its edges: the shadow's blur and spread at the sides,
 * and its offset under it (the menu's own 8 dp sits above and below).
 */
const SHADOW_ROOM = { side: 8, below: 4 } as const;

/** The menu's items in M3 Expressive's container, with the level 2 shadow. */
export function ExpressiveMenuItems(props: r<{ children: ReactNode }>) {
  const { tokens } = useTheme();
  const shape = Shapes.RoundedCorner(MENU.container);
  return (
    <DropdownMenu.Items>
      <Column
        modifiers={[
          padding(SHADOW_ROOM.side, 0, SHADOW_ROOM.side, SHADOW_ROOM.below),
        ]}
      >
        <Column
          modifiers={[
            ...LEVEL_2_SHADOWS.map((shadow) => dropShadow(shape, shadow)),
            clip(shape),
            background(androidColor(tokens.popover)),
            padding(MENU.padding, MENU.padding, MENU.padding, MENU.padding),
          ]}
        >
          {props.children}
        </Column>
      </Column>
    </DropdownMenu.Items>
  );
}

/**
 * One item's modifiers: its corners for where it sits in the menu, and when it
 * is the chosen option tertiaryContainer (`container`) with the medium shape.
 * Compose's item is 48 dp tall, past M3 Expressive's 44.
 */
export function expressiveItem(
  theme: r<Theme>,
  segment: r<Segment>,
  selected: boolean,
) {
  return [
    clip(Shapes.RoundedCorner(menuItemCorners(segment, selected))),
    ...(selected ? [background(androidColor(theme.tokens.container))] : []),
  ];
}
