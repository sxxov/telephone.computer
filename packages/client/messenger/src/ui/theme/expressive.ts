import type { ShapeName } from "../identity/shape/shapeArt";
import { ANDROID_SIZES } from "./sizes";

/**
 * Material 3 Expressive's shapes, as the kit draws them on Android (ui.md
 * section 1.10, C137). The values are the theme's roles (`radius.ts`,
 * `layout.ts`, `sizes.ts`, `motion.ts`). Compose controls take M3 from
 * `MaterialExpressiveTheme` themselves.
 */

export { physics } from "./motion";

/**
 * What an avatar or an icon container shows, and so which expressive shape it
 * takes (ui.md section 1.10): a person stays a circle; a group chat, a Space,
 * a selected avatar and a hero icon each take one of Material's shapes.
 */
export type ShapeRole =
  "person" | "group" | "space" | "selected" | "hero" | "icon";

export const SHAPE_OF: Record<ShapeRole, ShapeName> = {
  person: "circle",
  group: "cookie4Sided",
  space: "cookie9Sided",
  selected: "softBurst",
  hero: "cookie12Sided",
  icon: "circle",
};

/** M3's drag handle on a bottom sheet: a 32 x 4 dp pill, centred in a 48 dp tall area. */
export const DRAG_HANDLE = {
  width: 32,
  height: 4,
  area: ANDROID_SIZES.hit,
} as const;
