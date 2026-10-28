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
  /**
   * From the large title's line box to the control under it (search, or the
   * pills, or the content): UL-07's 16 pt from the title's baseline, less
   * the line box's room under the baseline (about 8 at 34/41 and at 28/36).
   */
  headerTitleToControl: number;
  /** From the search field to what follows it (the pills, or the content): UL-07's 10 pt. */
  headerControlGap: number;
  /** From the header's last control (the pills) to the list under it, the same as above the pills. */
  headerToList: number;
  /**
   * The touch room the filter pills' bar keeps above and below its pills, invisible: the touch target less the
   * pill's 32, halved. The header's gaps are drawn between the controls' own edges, so this is taken off them.
   */
  pillsBarRoom: number;
  /**
   * How far the filter pills' bar dissolves into its surface at its trailing
   * end while more pills follow (AD3-9): iOS's is the margin's 16; Android's is
   * 56 dp, fading in by how far they run on (the remaining distance over 56 dp),
   * so it reaches into the last visible label at rest and is gone at the end of
   * the scroll. The bar's own side margin ends its row, as it starts it.
   */
  chipBarEndFade: number;
  /**
   * iOS: the soft edge under a header with a pinned search field, below the field's own bottom, where the page's tone
   * hands over to the content passing under it: the system's scroll edge effect reaches only the bar's title, so the
   * field would show the words behind it as clear glass.
   */
  headerEdgeFade: number;
  /**
   * iOS: how far a list's rows end short of the A-Z index's column, beside it: the index sits in the 16 pt margin, whose
   * letters are 5 pt from the rows' edge, so the rows give up this much more (S9).
   */
  letterIndexInset: number;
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
  /**
   * iOS: the room the system's bottom toolbar (selection mode's capsule) takes above the home indicator, in the page's
   * scroll inset: 87 pt less the 34 pt home indicator on the iPhone 17 Pro, as the art director measured it
   * (UL-61). The list ends this far above the home indicator (plus its own fade), and the selection floor's page-tone
   * fill covers the same room, so its fade starts where the list ends. Android has no bottom toolbar: 0.
   */
  bottomToolbar: number;
  /** A field and the list it feeds are joined (R3-53). */
  fieldToList: number;
  /**
   * The font scale from which text is large: a line that holds a control's
   * words beside another control gives each its own line (`Stack`
   * `wrap="largeText"`), so the words are never cut short.
   */
  largeTextFrom: number;
};

/**
 * The header roles, in what is drawn (AD0-16): the title's baseline 16 pt
 * above the search field (the system's, UL-07; the role counts from the
 * title's line box, 8 under its baseline), then 16 from one control to the
 * next and 16 from the last control to the list, between the controls' own
 * edges, so the title is set apart at least as far as the controls are from
 * each other. All on the 4-point scale, the same on both platforms (§0 R-12).
 */
const HEADER = {
  headerTitleToControl: SPACING[2],
  headerControlGap: SPACING[4],
  headerToList: SPACING[4],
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
  // A 44 pt touch target around a 32 pt pill.
  pillsBarRoom: SPACING[1.5],
  chipBarEndFade: SPACING[4],
  headerEdgeFade: SPACING[4],
  letterIndexInset: SPACING[2],
  rowPaddingV: SPACING[2],
  rowLeadingGap: SPACING[3],
  segmentGap: SPACING[0],
  section: SPACING[8],
  item: SPACING[2],
  actionArea: SPACING[4],
  bottomToolbar: 53,
  fieldToList: SPACING[0],
  // Dynamic Type's xxL, the second size above the default Large.
  largeTextFrom: 1.235,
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
  // A 48 dp touch target around a 32 dp pill.
  pillsBarRoom: SPACING[2],
  chipBarEndFade: 56,
  headerEdgeFade: SPACING[4],
  // Android's fast scroller is a thumb over the list's edge, not a column of letters: the rows keep their width.
  letterIndexInset: 0,
  // M3 list items: 10 dp above and below the text, 12 dp after the leading element.
  rowPaddingV: 10,
  rowLeadingGap: SPACING[3],
  segmentGap: SPACING[0.5],
  section: SPACING[6],
  item: SPACING[2],
  actionArea: SPACING[4],
  bottomToolbar: SPACING[0],
  fieldToList: SPACING[0],
  // The system's first font size above Default ("Large"); M3's segmented labels are already tight at Default.
  largeTextFrom: 1.15,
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
