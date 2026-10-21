import { screenMargin } from "./layout";
import type { Theme } from "./theme";

/**
 * The list row's component roles (ui-library.md §5.5, §7.3): what the kit's
 * two row renderers read to draw a row at a density. Every number a row is
 * drawn with is decided here, from the size and layout roles, so the rows
 * themselves do no arithmetic on tokens.
 */

/** How dense a list is: a chat (a large avatar, the time and a count), a person, or a setting. */
export type RowDensity = "chat" | "contact" | "setting";

/** What leads a row, as far as its size goes. */
type LeadingKind = "avatar" | "space" | "icon" | "tile" | "logo";

type DensityRole = {
  /** The avatar's size role at this density. */
  avatar: "chatRow" | "list";
  /** The row's least height with one line of text and with two; it grows with the text. */
  oneLine: number;
  twoLines: number;
  /** A person's or a chat's name is the title's strong weight (ui.md 1.10, §5.5 emphasis). */
  strong: boolean;
  /** Above and below the content, where the density sets its own; else the list role `rowPaddingV`. */
  paddingV?: number;
};

/**
 * iOS: WhatsApp's and Messages' chat row (76 pt with a 52 pt avatar), a
 * people row at 56 pt (60 with a second line) with a 40 pt avatar, and the
 * system's 44 pt settings row (whatsapp-reference §1, §2).
 */
const IOS_DENSITY: Readonly<Record<RowDensity, DensityRole>> = {
  chat: { avatar: "chatRow", oneLine: 76, twoLines: 76, strong: true },
  contact: { avatar: "list", oneLine: 56, twoLines: 60, strong: true },
  setting: { avatar: "list", oneLine: 44, twoLines: 60, strong: false },
};

/**
 * Android: M3 list items, 56 and 72 dp by lines; the chat list's rows are 72
 * dp with 56 dp avatars (ui.md 1.10), the avatar 8 dp from the row's top and
 * bottom as M3 lays a 56 dp leading image, so the row is WhatsApp's 72 dp
 * rather than 76 (R3-13).
 */
const ANDROID_DENSITY: Readonly<Record<RowDensity, DensityRole>> = {
  chat: {
    avatar: "chatRow",
    oneLine: 72,
    twoLines: 72,
    strong: true,
    paddingV: 8,
  },
  contact: { avatar: "list", oneLine: 56, twoLines: 72, strong: true },
  setting: { avatar: "list", oneLine: 56, twoLines: 72, strong: false },
};

/** A row's numbers at a density, on this platform, at this window width. */
export type RowMetrics = {
  avatar: "chatRow" | "list";
  strong: boolean;
  minHeight: number;
  /** Start and end padding inside the row: the platform's list margin. */
  paddingH: number;
  paddingV: number;
  /** Between the leading element (and a leading mark) and the text. */
  gap: number;
  /** The width of the leading column, so titles line up whatever leads them (ui.md 6.8). */
  leadingWidth: number;
  /** Where an iOS separator starts: under the text. Android sets rows apart by space instead. */
  separatorInset: number;
  /** The space between the segments of a group: none on iOS (joined, divided by hairlines), 2 dp on Android. */
  segmentGap: number;
  /** A group's side margins inside the screen. */
  groupMargin: number;
};

function densityOf(theme: r<Theme>, density: RowDensity): r<DensityRole> {
  return (theme.platform === "ios" ? IOS_DENSITY : ANDROID_DENSITY)[density];
}

/** The width of what leads a row: an avatar at its size, else the row's fixed icon column. */
function leadingWidthOf(
  theme: r<Theme>,
  role: r<DensityRole>,
  leading: LeadingKind | undefined,
): number {
  if (leading === undefined) return 0;
  // A Space's icon is drawn at the avatar's size.
  return leading === "avatar" || leading === "space"
    ? theme.size.avatar[role.avatar]
    : theme.size.tile.row;
}

/** The numbers a row at `density` with `lines` lines of text and this leading element is drawn with. */
export function rowMetrics(
  theme: r<Theme>,
  density: RowDensity,
  options: r<{ lines: number; leading: LeadingKind | undefined }>,
  windowWidth: number,
): RowMetrics {
  const role = densityOf(theme, density);
  const margin = screenMargin(theme.layout.screenMargins, windowWidth).list;
  const gap = theme.layout.rowLeadingGap;
  const leadingWidth = leadingWidthOf(theme, role, options.leading);
  return {
    avatar: role.avatar,
    strong: role.strong,
    minHeight: options.lines > 1 ? role.twoLines : role.oneLine,
    paddingH: margin,
    paddingV: role.paddingV ?? theme.layout.rowPaddingV,
    gap,
    leadingWidth,
    separatorInset: margin + (leadingWidth === 0 ? 0 : leadingWidth + gap),
    segmentGap: theme.layout.segmentGap,
    groupMargin: margin,
  };
}

/**
 * A memory's row (`MemoryRow`): more room above and below its words than a
 * setting row, and its lines (words, owner and source, Space) set apart, so
 * a memory reads as one block (R3-24, "text too small, spacing too narrow").
 */
export function memoryRowMetrics(theme: r<Theme>): {
  paddingV: number;
  gap: number;
} {
  return { paddingV: theme.spacing[4], gap: theme.spacing[3] };
}

/** A group's numbers: the space above it, and where its header and footer sit. */
type SectionMetrics = {
  /** Above the group (and its header): the section role. */
  above: number;
  /** The header's and the footer's start: lined up with the rows' text in the group's padding. */
  textInset: number;
  /** Between the header and the group: M3's 8 dp, iOS's 8 pt. */
  headerBelow: number;
  /** Between the group and its footer. */
  footerAbove: number;
};

/** The numbers of a group of rows on this platform at this window width (ui.md 1.10, 6.8). */
export function sectionMetrics(
  theme: r<Theme>,
  windowWidth: number,
): SectionMetrics {
  const margin = screenMargin(theme.layout.screenMargins, windowWidth).list;
  return {
    above: theme.layout.section,
    textInset: 2 * margin,
    headerBelow: theme.layout.item,
    footerAbove: theme.layout.item,
  };
}

/**
 * Where a choice's mark sits in a row (§0 R-5): a radio leads the row on both
 * platforms; a multiple choice is a leading round check on iOS and a trailing
 * checkbox on Android, as Material's list items place it.
 */
export function markPlacement(
  theme: r<Theme>,
  kind: "single" | "multi",
): "leading" | "trailing" {
  return kind === "multi" && theme.platform === "android"
    ? "trailing"
    : "leading";
}

/** The size of a swipe action's button: as tall as the row, this wide. */
export function swipeActionWidth(theme: r<Theme>): number {
  return theme.size.avatar.chatRow + theme.spacing[6];
}

/**
 * Material's checkbox, as a virtualised row draws it without a Compose host
 * (the native form row draws the control itself): an 18 dp box with 2 dp
 * corners, filled when ticked, in its 24 dp icon box (M3 checkbox tokens).
 */
export const CHECKBOX = { box: 18, corner: 2 } as const;
