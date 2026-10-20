/**
 * Spacing (ui-library.md §5.5): one 4-point scale in the Tailwind style, read
 * only by the kit, and the named layout roles screens use through a kit
 * component's `layout` and `Stack gap`. A step's key is its Tailwind name
 * (4 points to the unit), so `SPACING[3]` is 12.
 */
export const SPACING = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
} as const;

/** The side margins of a screen: lists and titles, and the wider ones from a width up. */
export type ScreenMargins = {
  list: number;
  title: number;
  /** From this window width (points or dp) the wide margins apply. */
  wideFrom: number;
  wide: { list: number; title: number };
};

export type LayoutRoles = {
  /** The platform's layout margin (ui.md 1.4). Read it with `screenMargin`. */
  screenMargins: ScreenMargins;
  /** Between the large title and the control under it (search). Provisional until UL-07 measures iOS's header. */
  headerTitleToControl: number;
  /** Between the header's controls (search and the pill bar). Provisional, as above. */
  headerControlGap: number;
  /** Between the header and the list under it. Provisional, as above. */
  headerToList: number;
  /** Above and below a row's text. */
  rowPaddingV: number;
  /** Between a row's leading element and its text. */
  rowLeadingGap: number;
  /** Between the segments of one group: M3's 2 dp; iOS groups are joined. */
  segmentGap: number;
  /** Between groups. */
  section: number;
  /** Between items inside a group or a card. */
  item: number;
  /** Around the bottom action: its margins and the room above the system bar. */
  actionArea: number;
  /** A field and the list it feeds are joined (R3-53). */
  fieldToList: number;
};

/**
 * The header roles are the iOS system header's (Android takes the same
 * numbers); they are provisional until UL-07 measures it on the Simulator.
 */
const HEADER = {
  headerTitleToControl: SPACING[2],
  headerControlGap: SPACING[3],
  headerToList: SPACING[2],
} as const;

export const IOS_LAYOUT: LayoutRoles = {
  // UIKit's layout margins: 16 for lists and 20 for titles, 20 for both on the widest iPhones.
  screenMargins: {
    list: SPACING[4],
    title: SPACING[5],
    wideFrom: 414,
    wide: { list: SPACING[5], title: SPACING[5] },
  },
  ...HEADER,
  rowPaddingV: SPACING[2],
  rowLeadingGap: SPACING[3],
  segmentGap: SPACING[0],
  section: SPACING[8],
  item: SPACING[2],
  actionArea: SPACING[4],
  fieldToList: SPACING[0],
};

export const ANDROID_LAYOUT: LayoutRoles = {
  // M3: 16 dp at compact width, 24 dp from 600 dp (ui.md 1.10).
  screenMargins: {
    list: SPACING[4],
    title: SPACING[4],
    wideFrom: 600,
    wide: { list: SPACING[6], title: SPACING[6] },
  },
  ...HEADER,
  // M3 list items: 10 dp above and below the text, 12 dp after the leading element.
  rowPaddingV: 10,
  rowLeadingGap: SPACING[3],
  segmentGap: SPACING[0.5],
  section: SPACING[6],
  item: SPACING[2],
  actionArea: SPACING[4],
  fieldToList: SPACING[0],
};

/** A screen's side margins at a window width: the wide ones from `wideFrom` on. */
export function screenMargin(
  margins: r<ScreenMargins>,
  windowWidth: number,
): { list: number; title: number } {
  return windowWidth >= margins.wideFrom
    ? margins.wide
    : { list: margins.list, title: margins.title };
}
