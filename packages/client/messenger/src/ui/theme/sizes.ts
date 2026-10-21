import { ANDROID_LAYOUT } from "./layout";
import type { TypeStyleName } from "./typeStyles";

/**
 * Size roles (ui-library.md §5.5, §0 R-11): what a kit component draws an
 * icon, an avatar, a tile or a control at, by role, never per screen. The
 * touch target (`hit`) is never a visual size.
 */
type IconRole = "inline" | "row" | "button" | "buttonSmall" | "chip" | "hero";

/**
 * An icon's glyph size at the default text size, and on iOS the type style it
 * grows with (an SF Symbol scales with the text beside it). Android draws
 * Material Symbols in dp, which do not grow with the font size (ui.md 1.10).
 */
type IconSize = { glyph: number; scale: TypeStyleName | undefined };

type AvatarRole = "chatRow" | "list" | "inline" | "header" | "strip" | "bar";

type SizeRoles = {
  icon: Record<IconRole, IconSize>;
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
  };
};

const fixed = (glyph: number): IconSize => ({ glyph, scale: undefined });

/** iOS: SF Symbols scale with the text style beside them (ui.md 6.10). */
const IOS_SIZE_ROLES: SizeRoles = {
  icon: {
    inline: { glyph: 17, scale: "body" },
    row: { glyph: 18, scale: "rowTitle" },
    button: { glyph: 22, scale: "body" },
    buttonSmall: { glyph: 17, scale: "supporting" },
    chip: { glyph: 15, scale: "smallButton" },
    hero: fixed(28),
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
  },
};

/** Android: Material Symbols at 24 / 20 / 18 dp by role; M3 Expressive button heights (XS, S, M). */
const ANDROID_SIZE_ROLES: SizeRoles = {
  icon: {
    inline: fixed(18),
    row: fixed(24),
    button: fixed(24),
    buttonSmall: fixed(20),
    chip: fixed(18),
    hero: fixed(32),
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
  },
};

/** The theme's sizes: the roles, the touch target, and theme v1's names. */
export type Sizes = SizeRoles & {
  /** The smallest touch target: 44 pt on iOS, 48 dp on Android. */
  hit: number;
  /** @deprecated Read `control.iconButton`. */
  iconButton: number;
  /** @deprecated Read `control.iconButtonSmall`. */
  iconButtonSmall: number;
  /** @deprecated The primary and secondary button heights; read `control.button`. */
  button: number;
  /** @deprecated A search field; read `control.search`. */
  field: number;
  /** One-line and two-line list rows, and a row that leads with a person. */
  row: number;
  rowTall: number;
  rowProminent: number;
  /** @deprecated Read `tile.row` and `icon.row`. */
  iconTile: number;
  iconTileGlyph: number;
  /** Where a list's separator starts, by what leads the row. */
  inset: { none: number; icon: number; app: number; avatar: number };
  /** Network badge and its offset past the avatar's corner. */
  networkBadge: number;
  networkBadgeOffset: number;
  /** The room scrolled content leaves above the bottom action's button on iOS, which floats over it. */
  actionInset: number;
  /** The bottom action area on Android, in the page colour, above the navigation bar. */
  actionBar: number;
};

export const IOS_SIZES: Sizes = {
  ...IOS_SIZE_ROLES,
  hit: 44,
  iconButton: IOS_SIZE_ROLES.control.iconButton,
  iconButtonSmall: IOS_SIZE_ROLES.control.iconButtonSmall,
  button: IOS_SIZE_ROLES.control.button.large,
  field: IOS_SIZE_ROLES.control.search,
  row: 60,
  rowTall: 64,
  rowProminent: 76,
  iconTile: IOS_SIZE_ROLES.tile.row,
  iconTileGlyph: IOS_SIZE_ROLES.icon.row.glyph,
  inset: { none: 16, icon: 60, app: 74, avatar: 80 },
  networkBadge: 16,
  networkBadgeOffset: -4,
  actionInset: 90,
  actionBar: 0,
};

export const ANDROID_SIZES: Sizes = {
  ...ANDROID_SIZE_ROLES,
  hit: 48,
  iconButton: ANDROID_SIZE_ROLES.control.iconButton,
  iconButtonSmall: ANDROID_SIZE_ROLES.control.iconButtonSmall,
  // The small (40 dp) button; the bottom action is the medium one.
  button: ANDROID_SIZE_ROLES.control.button.medium,
  // M3's search bar until the 48 dp field lands (UL-13).
  field: ANDROID_SIZE_ROLES.control.field,
  row: 56,
  rowTall: 72,
  rowProminent: 80,
  iconTile: ANDROID_SIZE_ROLES.tile.row,
  iconTileGlyph: ANDROID_SIZE_ROLES.icon.row.glyph,
  inset: { none: 16, icon: 16, app: 16, avatar: 16 },
  networkBadge: 16,
  networkBadgeOffset: -2,
  actionInset: 0,
  // The bottom action's button with its area above and below it (ui.md 1.10).
  actionBar:
    ANDROID_SIZE_ROLES.control.button.large + 2 * ANDROID_LAYOUT.actionArea,
};
