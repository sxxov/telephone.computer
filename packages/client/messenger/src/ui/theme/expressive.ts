import type { ShapeName } from "../components/shapeArt";
import { ANDROID_LAYOUT } from "./layout";
import { MOTION_ROLES } from "./motion";
import {
  ANDROID_RADII,
  M3_CORNER,
  cornerStyle,
  segmentRadii,
  type CornerStyle,
  type Segment,
} from "./radius";
import { ANDROID_SIZES } from "./sizes";

/**
 * Material 3 Expressive, as the kit draws it on Android (ui.md section 1.10,
 * C137). The values are the theme's roles (`radius.ts`, `layout.ts`,
 * `sizes.ts`, `motion.ts`); the names here are theme v1's and stay until
 * UL-30. Compose controls take M3 from `MaterialExpressiveTheme` themselves.
 */

export type { Segment };
export { physics } from "./motion";

/** @deprecated The M3 Expressive corner scale; read the radius roles (`theme.radius`). */
export const CORNER = M3_CORNER;

/**
 * @deprecated A segmented list group (`ListItemDefaults.segmentedShapes`),
 * read the layout and radius roles: segments 2 dp apart, the group's outside
 * corners large and the corners between segments extra small. Rows are 56,
 * 72 and 88 dp tall for one, two and three lines, and grow with the text.
 */
export const LIST = {
  gap: ANDROID_LAYOUT.segmentGap,
  outer: ANDROID_RADII.segmentOuter,
  inner: ANDROID_RADII.segmentInner,
  /** Between the leading element and the text. */
  between: ANDROID_LAYOUT.rowLeadingGap,
  /** Above and below the text. */
  vertical: ANDROID_LAYOUT.rowPaddingV,
  oneLine: ANDROID_SIZES.row,
  twoLine: ANDROID_SIZES.rowTall,
  threeLine: 88,
  /** The space between two groups. */
  groupGap: ANDROID_LAYOUT.section,
} as const;

/** @deprecated The corners of the segment at `index` of `count`; use `segmentRadii`. */
export function segmentCorners(segment: r<Segment>): CornerStyle {
  return cornerStyle(segmentRadii(segment, LIST.outer, LIST.inner));
}

/** @deprecated The M3 Expressive motion scheme; read `theme.motion`. */
export const MOTION = {
  spatial: MOTION_ROLES.spatial,
  effects: MOTION_ROLES.effects,
} as const;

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

/** @deprecated The bottom action: read `theme.size.control.button.large` and `theme.layout.actionArea`. */
export const BOTTOM_ACTION = {
  button: ANDROID_SIZES.control.button.large,
  margin: ANDROID_LAYOUT.actionArea,
} as const;

/** M3's drag handle on a bottom sheet: a 32 x 4 dp pill, centred in a 48 dp tall area. */
export const DRAG_HANDLE = {
  width: 32,
  height: 4,
  area: ANDROID_SIZES.hit,
} as const;
