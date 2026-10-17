import { FONT_SCALE_MAX, FONT_SCALE_MAX_COMPACT } from "../../limits";
import { concentric } from "./radius";

/**
 * The text roles. The sizes come from the design's type scale (34, 28, 22,
 * 17, 15, 13, 11); Android keeps Material 3's own sizes at the same roles.
 */
export type TextRole =
  | "largeTitle"
  | "tab"
  | "title"
  | "headline"
  | "body"
  | "callout"
  | "caption"
  | "micro";

export type FontWeight = "400" | "500" | "600" | "700";

/** The iOS text style a role scales with (`Text`'s `dynamicTypeRamp`). */
export type DynamicTypeRamp =
  | "caption2"
  | "caption1"
  | "footnote"
  | "subheadline"
  | "callout"
  | "body"
  | "headline"
  | "title3"
  | "title2"
  | "title1"
  | "largeTitle";

export type TypeStyle = {
  fontSize: number;
  lineHeight: number;
  fontWeight: FontWeight;
  letterSpacing: number;
  /** How far large text may grow this role (see limits.ts). */
  maxFontSizeMultiplier: number;
};

/** The weight a role takes when a screen asks for `strong`. */
export const STRONG_WEIGHT: FontWeight = "600";

function style(
  fontSize: number,
  lineHeight: number,
  fontWeight: FontWeight,
  options: r<{ letterSpacing?: number; compact?: boolean }> = {},
): TypeStyle {
  return {
    fontSize,
    lineHeight,
    fontWeight,
    letterSpacing: options.letterSpacing ?? 0,
    maxFontSizeMultiplier:
      options.compact === true ? FONT_SCALE_MAX_COMPACT : FONT_SCALE_MAX,
  };
}

export const IOS_TYPE: Record<TextRole, TypeStyle> = {
  largeTitle: style(34, 41, "700", { letterSpacing: 0.2 }),
  tab: style(28, 34, "700", { compact: true }),
  title: style(22, 28, "600"),
  headline: style(17, 22, "600"),
  body: style(17, 22, "400"),
  callout: style(15, 20, "400"),
  caption: style(13, 18, "400"),
  micro: style(11, 13, "600", { letterSpacing: 0.3, compact: true }),
};

/**
 * The iOS text style each role follows as the person changes the text size
 * (ui.md section 1.3), so Dynamic Type grows it along that style's own curve.
 * The sizes above are those styles at the default text size. Android has no
 * ramp: React Native scales its sp sizes by the system font size.
 */
export const IOS_RAMP: Record<TextRole, DynamicTypeRamp> = {
  largeTitle: "largeTitle",
  tab: "title1",
  title: "title2",
  headline: "headline",
  body: "body",
  callout: "subheadline",
  caption: "footnote",
  micro: "caption2",
};

export const ANDROID_TYPE: Record<TextRole, TypeStyle> = {
  largeTitle: style(28, 36, "400"),
  tab: style(16, 24, "500", { compact: true }),
  title: style(22, 28, "400"),
  headline: style(16, 24, "500"),
  body: style(16, 24, "400"),
  callout: style(14, 20, "400"),
  caption: style(12, 16, "400"),
  micro: style(11, 16, "600", { compact: true }),
};

/** Spacing steps; screen sides are `lg` (lists) or `xl` (titles). */
export const SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/**
 * The smallest touch target in points on iOS. Android's is 48 dp; kit code
 * reads it from `theme.size.hit`, and this stays for files still sized in
 * iOS points until their own cards move them.
 */
export const HIT_TARGET = 44;

export type Radii = {
  /** Cards, grouped cells and explanation panels. */
  card: number;
  /** Capsule fields and buttons are half their height; this is the 44 pt one. */
  capsule: number;
  /** An outer bubble corner. */
  bubble: number;
  /** A corner touching a neighbouring bubble, or the bubble's tail. */
  bubbleTight: number;
  sheet: number;
  /** An element inside a sheet, inset by 12 points. */
  sheetInner: number;
  /** A card in the timeline, beside the bubbles, and its rows inset by 6. */
  inlineCard: number;
  inlineCardInner: number;
};

/** How far content sits inside a sheet's edge, and a row inside a card. */
const SHEET_INSET = 12;
const CARD_INSET = 6;

function radii(card: number, sheet: number, inlineCard: number): Radii {
  return {
    card,
    capsule: 22,
    bubble: 18,
    bubbleTight: 6,
    sheet,
    sheetInner: concentric(sheet, SHEET_INSET),
    inlineCard,
    inlineCardInner: concentric(inlineCard, CARD_INSET),
  };
}

export const IOS_RADII: Radii = radii(18, 30, 20);
export const ANDROID_RADII: Radii = radii(16, 28, 16);

export type Sizes = {
  /** The smallest touch target: 44 pt on iOS, 48 dp on Android. */
  hit: number;
  /** Round icon buttons, regular and small (small keeps the touch target). */
  iconButton: number;
  iconButtonSmall: number;
  /** The primary and secondary button heights. */
  button: number;
  /** A search field: the capsule on iOS, Material's search bar on Android. */
  field: number;
  /** One-line and two-line list rows. */
  row: number;
  rowTall: number;
  /** A row that leads with a person or a profile: the chat row's height. */
  rowProminent: number;
  /** The icon tile that leads a row, and the glyph inside it. */
  iconTile: number;
  iconTileGlyph: number;
  /** Where a list's separator starts, by what leads the row. */
  inset: { none: number; icon: number; app: number; avatar: number };
  /** Network badge and its offset past the avatar's corner. */
  networkBadge: number;
  networkBadgeOffset: number;
  /** The fade over scrolled content: behind a bottom action and in a sheet. */
  actionFade: number;
  sheetFade: number;
  /** The header's height below the status bar; the fade under it covers this. */
  headerHeight: number;
  /** Where content starts below the status bar when the header floats (iOS). */
  headerContent: number;
  /** The bottom bar on Android, flat. */
  actionBar: number;
};

export const IOS_SIZES: Sizes = {
  hit: 44,
  iconButton: 44,
  iconButtonSmall: 32,
  button: 52,
  field: 44,
  row: 60,
  rowTall: 64,
  rowProminent: 76,
  iconTile: 30,
  iconTileGlyph: 18,
  inset: { none: 16, icon: 60, app: 74, avatar: 80 },
  networkBadge: 16,
  networkBadgeOffset: -4,
  actionFade: 90,
  sheetFade: 52,
  headerHeight: 58,
  headerContent: 56,
  actionBar: 0,
};

export const ANDROID_SIZES: Sizes = {
  hit: 48,
  iconButton: 40,
  iconButtonSmall: 28,
  button: 40,
  field: 56,
  row: 56,
  rowTall: 72,
  rowProminent: 80,
  iconTile: 40,
  iconTileGlyph: 22,
  inset: { none: 16, icon: 16, app: 16, avatar: 16 },
  networkBadge: 16,
  networkBadgeOffset: -2,
  actionFade: 0,
  sheetFade: 52,
  headerHeight: 64,
  headerContent: 0,
  actionBar: 80,
};
