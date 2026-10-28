import { ANDROID_LAYOUT } from "./layout";
import type { TypeStyleName } from "./typeStyles";

/**
 * Size roles (ui-library.md §5.5, §0 R-11, C142): what a kit component draws
 * an icon, an avatar, a tile or a control at, by role, never per screen. The
 * touch target (`hit`) is never a visual size.
 *
 * An icon is one of two kinds. Beside words it is 1em of the type style of
 * those words, so it is the words' size at every text size, on both platforms:
 * the role is named for that style (`body`, `supporting`, `caption`, `micro`,
 * `button` for a labelled button's glyph, `smallButton` for a small button's
 * and a chip's). On its own it takes one standalone size per platform and
 * grows with the text: `iconButton` (an icon-only button, a bar button, a
 * field's action, a tile's glyph), `iconButtonSmall` (the small icon button's,
 * in its smaller circle), `field` (the magnifier of a search field), `row` (a
 * row's leading glyph) and `hero` (in a hero tile). Both kinds are drawn by `glyphMetrics` (`glyph.ts`).
 */
export type IconRole =
  | "body"
  | "supporting"
  | "caption"
  | "micro"
  | "button"
  | "smallButton"
  | "trailing"
  | "iconButton"
  | "iconButtonSmall"
  | "field"
  | "row"
  | "hero";

/**
 * An icon's size: `text` is 1em of a type style (the words beside it);
 * `alone` is a glyph size in points or dp at the default text size, which
 * grows with the text but is held to the compact cap, because the tile around
 * it keeps its size (an icon button's circle grows with its glyph).
 */
type IconSpec =
  | {
      kind: "text";
      style: TypeStyleName;
      /** The share of 1em its box takes (1 when left out): a trailing glyph's ink is about 0.6em (OWN-5, T15). */
      scale?: number;
      /** Drawn at the stem of the words' weight, not a step heavier: a subordinate glyph, never outweighing them. */
      stem?: true;
    }
  | { kind: "alone"; glyph: number };

const beside = (style: TypeStyleName): IconSpec => ({ kind: "text", style });
const alone = (glyph: number): IconSpec => ({ kind: "alone", glyph });

/**
 * A trailing action glyph at the end of a row of words (the Insert arrow of a suggestion, OWN-5, T15): a diagonal
 * fills its whole box, so at 1em it reads larger and heavier than the letters. Its box is a share of the words' em
 * that draws the arrow's ink at about 0.6em (10 pt on 17 pt body, about 10 dp on 16 sp), at the words' own weight.
 * An SF Symbol's arrow fills about 75 % of its box, a Material Symbol's about 64 %, so the Material box is the larger
 * share (measured on the Simulator and the emulator at the default size).
 */
const trailing = (scale: number): IconSpec => ({
  kind: "text",
  style: "body",
  scale,
  stem: true,
});

/** The icons beside words, by the style of those words: the same on both platforms, because the styles differ. */
const BESIDE_WORDS = {
  body: beside("body"),
  supporting: beside("supporting"),
  caption: beside("caption"),
  micro: beside("micro"),
  button: beside("button"),
  smallButton: beside("smallButton"),
} as const satisfies Partial<Record<IconRole, IconSpec>>;

type AvatarRole = "chatRow" | "list" | "inline" | "header" | "strip" | "bar";

type SizeRoles = {
  icon: Record<IconRole, IconSpec>;
  avatar: Record<AvatarRole, number>;
  /** The container a row's leading icon sits in, and a hero icon's tile or expressive shape. */
  tile: { row: number; hero: number };
  control: {
    /** Button heights: small (in rows), medium, and large (the bottom action). */
    button: { small: number; medium: number; large: number };
    iconButton: number;
    iconButtonSmall: number;
    field: number;
    search: number;
    chip: number;
    /** The segmented control's height at the default text size; it grows with the titles (UL-38). */
    segmented: number;
    /** The width of the progress bar at the end of a native row. */
    progress: number;
    /**
     * How far a small button's touch frame (the touch target) reaches above and below its capsule: half the touch
     * target less the button, so a row can lay the button out at its capsule's height and keep the target (a row
     * with a button was taller than its siblings, T4).
     */
    hitOverhang: number;
    /** The widths of the placeholders of a row's trailing parts (OWN-6): a value ("Linked") and a small button (Revoke). */
    skeleton: { value: number; button: number };
  };
};

/** iOS: the standalone glyph is 22 pt (an SF Symbol at the system's bar and button size); a small icon button's 17. */
const IOS_SIZE_ROLES: SizeRoles = {
  icon: {
    ...BESIDE_WORDS,
    trailing: trailing(0.78),
    iconButton: alone(22),
    iconButtonSmall: alone(17),
    // The magnifier in a search field: the system field's, 16.3 pt of ink (AD4-4), in the 22 pt column the field gives it.
    field: alone(20.4),
    row: alone(22),
    hero: alone(28),
  },
  // `bar`: the person's avatar as a bar button fills the 44 pt glass circle beside it (DR-15).
  avatar: {
    chatRow: 52,
    list: 40,
    inline: 36,
    header: 96,
    strip: 52,
    bar: 44,
  },
  // A row's symbol sits in a fixed column with no tile (ui.md 6.8).
  tile: { row: 30, hero: 56 },
  control: {
    button: { small: 32, medium: 44, large: 52 },
    iconButton: 44,
    iconButtonSmall: 32,
    field: 44,
    search: 44,
    chip: 32,
    segmented: 32,
    progress: 72,
    // (44 - 32) / 2: a 44 pt target round a 32 pt capsule.
    hitOverhang: 6,
    skeleton: { value: 56, button: 72 },
  },
};

/** Android: the standalone glyph is Material's 24 dp (20 in a small icon button, 32 in a hero shape); M3 Expressive button heights (XS, S, M). */
const ANDROID_SIZE_ROLES: SizeRoles = {
  icon: {
    ...BESIDE_WORDS,
    // 17 dp (1.06 of the 16 sp body em): its ink is then about 10 dp, 0.6 em (UL-67-OWN5-android-1: 15 dp drew 8 dp).
    trailing: trailing(1.06),
    iconButton: alone(24),
    iconButtonSmall: alone(20),
    field: alone(24),
    row: alone(24),
    hero: alone(32),
  },
  // `bar`: M3's top app bar avatar, 32 dp in its 48 dp target.
  avatar: {
    chatRow: 56,
    list: 40,
    inline: 36,
    header: 96,
    strip: 52,
    bar: 32,
  },
  // A row's icon sits in a 40 dp circle; a hero icon in a 56 dp expressive shape.
  tile: { row: 40, hero: 56 },
  control: {
    button: { small: 32, medium: 40, large: 56 },
    iconButton: 40,
    iconButtonSmall: 28,
    field: 56,
    // R-6: 48 dp, short of M3's 56.
    search: 48,
    chip: 32,
    segmented: 40,
    progress: 72,
    // (48 - 32) / 2: a 48 dp target round a 32 dp capsule.
    hitOverhang: 8,
    skeleton: { value: 56, button: 72 },
  },
};

/** The theme's sizes: the roles and the touch target. */
export type Sizes = SizeRoles & {
  /** The smallest touch target: 44 pt on iOS, 48 dp on Android. */
  hit: number;
  /** One-line and two-line list rows, and a row that leads with a person. */
  row: number;
  rowTall: number;
  rowProminent: number;
  /** Where a list's separator starts, by what leads the row. */
  inset: { none: number; icon: number; app: number; avatar: number };
  /** Network badge and its offset past the avatar's corner. */
  networkBadge: number;
  networkBadgeOffset: number;
  /** The room scrolled content leaves above the bottom action's button on iOS, which floats over it. */
  actionInset: number;
  /** The bottom action area on Android, in the page colour, above the navigation bar. */
  actionBar: number;
  /** A line the kit draws itself (the rule under a quoted reply): one point or dp. */
  line: number;
};

/**
 * Where a native presenter (the system dialog) is mounted: a view it needs in
 * the tree, one point square and out of the layout, which nothing sees.
 */
export const NATIVE_ANCHOR = {
  position: "absolute",
  width: 1,
  height: 1,
} as const;

export const IOS_SIZES: Sizes = {
  ...IOS_SIZE_ROLES,
  hit: 44,
  row: 60,
  rowTall: 64,
  rowProminent: 76,
  inset: { none: 16, icon: 60, app: 74, avatar: 80 },
  networkBadge: 16,
  networkBadgeOffset: -4,
  actionInset: 90,
  actionBar: 0,
  line: 1,
};

export const ANDROID_SIZES: Sizes = {
  ...ANDROID_SIZE_ROLES,
  hit: 48,
  row: 56,
  rowTall: 72,
  rowProminent: 80,
  inset: { none: 16, icon: 16, app: 16, avatar: 16 },
  networkBadge: 16,
  networkBadgeOffset: -2,
  actionInset: 0,
  // The bottom action's button with its area above and below it (ui.md 1.10).
  actionBar:
    ANDROID_SIZE_ROLES.control.button.large + 2 * ANDROID_LAYOUT.actionArea,
  line: 1,
};
