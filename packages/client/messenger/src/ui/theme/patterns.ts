/**
 * The few values the shared patterns (ui-library.md §7.8) read that the
 * general roles do not name. Only the kit reads them.
 */
import { SPACING } from "./layout";
import { IOS_SIZES } from "./sizes";

export const PATTERN_ROLES = {
  /** The accent ring round a chosen card (ui.md 3.9: "The selected card has an accent ring"), in points or dp. */
  choiceRing: 2,
  /** A Space colour's swatch inside its touch target (Space Details), the ring round it included. */
  swatch: 28,
  /**
   * The share of the window a sheet's list takes while the sheet fits its
   * content (today's sheet, UL-14 may give it detents): the search field
   * stays above it and the rest scrolls.
   */
  sheetListShare: 0.6,
  /** The widest a pick's first name in the picked strip is drawn: the strip avatar (the same on both platforms) and a little more. */
  stripName: IOS_SIZES.avatar.strip + SPACING[4],
  /** The brand lockup's drawn height on the welcome page (C137): the mark over the wordmark, the one thing on the page. */
  lockup: 120,
  /** A gallery's photos: three to a row, as the system's photo grids are, a hairline apart. */
  mediaColumns: 3,
  mediaGap: SPACING[0.5],
  /** The newest photos a group's row shows above its title (ui.md 3.5: "a strip of four square photo tiles"). */
  mediaStripSlots: 4,
  /** Android's fast-scroll thumb beside a long list grouped by letter (AD0-102): Material's 4 by 48 dp pill, as Contacts draws it. */
  fastScrollThumb: { width: 4, height: 48 },
  /** The letter bubble beside the thumb while it is dragged: the hero tile's size. */
  fastScrollBubble: SPACING[4] * 3 + SPACING[2],
} as const;
