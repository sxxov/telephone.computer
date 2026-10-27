import { ANDROID_SIZES, IOS_SIZES } from "./sizes";

/**
 * Corners (ui-library.md §5.5): radius roles per platform, one corner helper
 * for a shape in a group (`segmentRadii`), and `concentric` as the only way to
 * derive an inner radius. Android's values are M3 Expressive's corner scale.
 */

/** The M3 Expressive corner scale, in dp (`material3` 1.5). */
const M3_CORNER = {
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
 * A capsule: half the shape's height. React Native and Compose both cap a
 * corner at half the shorter side, so a radius this large draws a capsule at
 * any height.
 */
const FULL = 1000;

type RadiusRoles = {
  /** Buttons, icon buttons, search fields and pills: a capsule. */
  control: number;
  /** A text field. */
  field: number;
  /** A chip or a pill (§0 R-7). */
  chip: number;
  /** A card or an explanation panel. */
  card: number;
  /** A list group's outside corners and the corners between its segments. */
  segmentOuter: number;
  segmentInner: number;
  /**
   * The top corners of a container the app draws like a sheet: a dialog on
   * Android, the contained chat list and the reply sheet on iOS. The system's
   * own sheets draw their own corners, and so do Material's menus (Compose).
   */
  sheet: number;
  /** A bubble's outer corner, and one that touches a neighbouring bubble or is its tail. */
  bubble: number;
  bubbleJoined: number;
  /** A photo tile in a group's row or a grid: concentric with the group's corner at the row's inset. */
  thumbnail: number;
  /** A card in the timeline, beside the bubbles, and its rows, inset by `CARD_INSET`. */
  inlineCard: number;
  inlineCardInner: number;
  /** The corner between two rows of a timeline card. */
  inlineCardJoined: number;
  /** A large button's capsule as a number, for a native button that takes one (Sign in with Apple): half its height. */
  buttonLarge: number;
  /** The message field of the composer: a capsule at one line (half the touch target it is as tall as), the same corner as it grows (AD0-61). */
  messageField: number;
};

/** How far a row sits inside a timeline card. */
const CARD_INSET = 6;

/**
 * iOS: one card radius (18) for cards, list groups and the timeline's cards,
 * and capsules for controls. The system draws its own menus, alerts and
 * sheets, and the app writes none of their radii (AD0-17).
 */
const IOS_CARD = 18;
const IOS_JOINED = 6;
/**
 * The top corners of the one sheet the app draws itself on iOS (the reply sheet), so it
 * reads as the system's own sheets beside it: measured on the Simulator's sheet at the
 * same scale, whose corner is about a third rounder than the 30 this was (AD0-17).
 */
const IOS_SHEET = 40;

const IOS_ROLES: RadiusRoles = {
  control: FULL,
  field: 12,
  chip: FULL,
  card: IOS_CARD,
  segmentOuter: IOS_CARD,
  segmentInner: 0,
  sheet: IOS_SHEET,
  bubble: 18,
  bubbleJoined: IOS_JOINED,
  thumbnail: 12,
  inlineCard: IOS_CARD,
  inlineCardInner: concentric(IOS_CARD, CARD_INSET),
  inlineCardJoined: IOS_JOINED,
  buttonLarge: IOS_SIZES.control.button.large / 2,
  messageField: IOS_SIZES.hit / 2,
};

/** Android: M3 Expressive (ui.md 1.10). */
const ANDROID_ROLES: RadiusRoles = {
  control: FULL,
  field: M3_CORNER.extraSmall,
  chip: FULL,
  card: M3_CORNER.large,
  segmentOuter: M3_CORNER.large,
  segmentInner: M3_CORNER.extraSmall,
  sheet: M3_CORNER.extraLarge,
  bubble: 18,
  bubbleJoined: 6,
  thumbnail: M3_CORNER.small,
  inlineCard: M3_CORNER.large,
  inlineCardInner: concentric(M3_CORNER.large, CARD_INSET),
  inlineCardJoined: M3_CORNER.extraSmall,
  buttonLarge: ANDROID_SIZES.control.button.large / 2,
  messageField: ANDROID_SIZES.hit / 2,
};

/**
 * The radius of a shape inset into a rounded outer shape, at the corner they
 * share: outer minus inset, so both curves keep one centre (concentric).
 */
export function concentric(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}

/** The theme's radii: the roles. */
export type Radii = RadiusRoles;

export const IOS_RADII: Radii = IOS_ROLES;
export const ANDROID_RADII: Radii = ANDROID_ROLES;

/** The four corners of a rounded shape, as React Native names them. */
export type Corner = "topLeft" | "topRight" | "bottomRight" | "bottomLeft";
export type CornerRadii = Record<Corner, number>;

/** What a rounded shape needs as a React Native style. */
export type CornerStyle = {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomRightRadius: number;
  borderBottomLeftRadius: number;
};

/** One corner set as Compose's rounded shape takes it. */
export type ComposeCorners = {
  topStart: number;
  topEnd: number;
  bottomStart: number;
  bottomEnd: number;
};

/** Where a segment sits in its group: its index and the group's length. */
export type Segment = { index: number; count: number };

/** Every corner the same, or the listed corners with the rest square. */
export function corners(radius: number | r<Partial<CornerRadii>>): CornerRadii {
  if (typeof radius === "number")
    return {
      topLeft: radius,
      topRight: radius,
      bottomRight: radius,
      bottomLeft: radius,
    };
  return {
    topLeft: radius.topLeft ?? 0,
    topRight: radius.topRight ?? 0,
    bottomRight: radius.bottomRight ?? 0,
    bottomLeft: radius.bottomLeft ?? 0,
  };
}

/**
 * The one corner helper for a shape in a group (a list's segments, a menu's
 * items, a button group): `outer` where the segment meets the group's edge,
 * `inner` between segments.
 */
export function segmentRadii(
  segment: r<Segment>,
  outer: number,
  inner: number,
): CornerRadii {
  const top = segment.index === 0 ? outer : inner;
  const bottom = segment.index === segment.count - 1 ? outer : inner;
  return corners({
    topLeft: top,
    topRight: top,
    bottomRight: bottom,
    bottomLeft: bottom,
  });
}

/**
 * The corners of an element inset into an outer shape. A corner the element
 * shares with the outer shape is concentric with it; the other corners take
 * `elsewhere` (6 to 8 points in the design), capped by the outer corner so an
 * inner corner is never rounder than the shape around it.
 */
export function innerCorners(
  outer: r<CornerRadii>,
  inset: number,
  shared: readonly Corner[],
  elsewhere: number,
): CornerRadii {
  const pick = (corner: Corner): number =>
    shared.includes(corner)
      ? concentric(outer[corner], inset)
      : Math.min(elsewhere, outer[corner]);
  return {
    topLeft: pick("topLeft"),
    topRight: pick("topRight"),
    bottomRight: pick("bottomRight"),
    bottomLeft: pick("bottomLeft"),
  };
}

export function cornerStyle(radii: r<CornerRadii>): CornerStyle {
  return {
    borderTopLeftRadius: radii.topLeft,
    borderTopRightRadius: radii.topRight,
    borderBottomRightRadius: radii.bottomRight,
    borderBottomLeftRadius: radii.bottomLeft,
  };
}

/** Corners as Compose's rounded shape takes them (start is left, as the app is left to right). */
export function composeCorners(radii: r<CornerRadii>): ComposeCorners {
  return {
    topStart: radii.topLeft,
    topEnd: radii.topRight,
    bottomStart: radii.bottomLeft,
    bottomEnd: radii.bottomRight,
  };
}
