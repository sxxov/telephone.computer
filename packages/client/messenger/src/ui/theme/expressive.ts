import type { ShapeName } from "../components/shapeArt";

/**
 * Material 3 Expressive, as the kit draws it on Android (ui.md section 1.10,
 * C137): the values of `material3` 1.5, the version `@expo/ui` 57 ships, read
 * from its tokens. Compose controls take them from `MaterialExpressiveTheme`
 * themselves; the views the kit draws in React Native take them from here.
 */

/** The M3 Expressive corner scale, in dp. */
export const CORNER = {
  none: 0,
  extraSmall: 4,
  small: 8,
  medium: 12,
  large: 16,
  largeIncreased: 20,
  extraLarge: 28,
  extraLargeIncreased: 32,
  extraExtraLarge: 48,
} as const;

/**
 * A segmented list group (`ListItemDefaults.segmentedShapes`): segments 2 dp
 * apart, the group's outside corners large and the corners between segments
 * extra small. Rows are 56, 72 and 88 dp tall for one, two and three lines,
 * and grow with the text.
 */
export const LIST = {
  gap: 2,
  outer: CORNER.large,
  inner: CORNER.extraSmall,
  /** Between the leading element and the text. */
  between: 12,
  /** Above and below the text. */
  vertical: 10,
  oneLine: 56,
  twoLine: 72,
  threeLine: 88,
  /** The space between two groups. */
  groupGap: 24,
} as const;

/** Where a segment sits in its group: its index and the group's length. */
export type Segment = { index: number; count: number };

export type SegmentCorners = {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomLeftRadius: number;
  borderBottomRightRadius: number;
};

/** The corners of the segment at `index` of `count`: large outside the group, extra small between segments. */
export function segmentCorners(segment: r<Segment>): SegmentCorners {
  const top = segment.index === 0 ? LIST.outer : LIST.inner;
  const bottom = segment.index === segment.count - 1 ? LIST.outer : LIST.inner;
  return {
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
  };
}

/**
 * A spring, as Compose's `spring(dampingRatio, stiffness)` takes it, for the
 * views the kit animates itself. Reanimated's `withSpring` takes the same two
 * numbers as `dampingRatio` and `stiffness`.
 */
export type Spring = { dampingRatio: number; stiffness: number };

/**
 * The M3 Expressive motion scheme (`ExpressiveMotionTokens`): spatial springs
 * move position and size, with a little bounce; effects springs fade colour
 * and opacity, with none.
 */
export const MOTION = {
  spatial: {
    fast: { dampingRatio: 0.6, stiffness: 800 },
    default: { dampingRatio: 0.8, stiffness: 380 },
    slow: { dampingRatio: 0.8, stiffness: 200 },
  },
  effects: {
    fast: { dampingRatio: 1, stiffness: 3800 },
    default: { dampingRatio: 1, stiffness: 1600 },
    slow: { dampingRatio: 1, stiffness: 800 },
  },
} as const satisfies Record<string, Record<string, Spring>>;

/**
 * A spring as React Native's `Animated.spring` takes it: its stiffness and its
 * damping for a mass of 1 (damping = 2 x ratio x sqrt(stiffness)).
 */
export function physics(spring: r<Spring>): {
  stiffness: number;
  damping: number;
  mass: number;
} {
  return {
    stiffness: spring.stiffness,
    damping: 2 * spring.dampingRatio * Math.sqrt(spring.stiffness),
    mass: 1,
  };
}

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

/** The bottom action (ui.md 1.10): the medium filled button, 16 dp from the margins and the navigation bar. */
export const BOTTOM_ACTION = {
  button: 56,
  margin: 16,
} as const;

/** M3's drag handle on a bottom sheet: a 32 x 4 dp pill, centred in a 48 dp tall area. */
export const DRAG_HANDLE = { width: 32, height: 4, area: 48 } as const;
