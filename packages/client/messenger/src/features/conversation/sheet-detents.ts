/**
 * The reply sheet's two heights (ui.md 3.4): the strip, and about half the
 * screen. iOS's sheet rests at either (`presentationDetents`); every number
 * here is in points from the screen's bottom edge, which is where the sheet
 * is anchored, so the timeline behind it knows how far up the sheet reaches.
 */

/**
 * The strip's content: the drag indicator's room above it and the strip's own
 * row (56, or two lines of the message with the padding around them). The
 * home indicator's height comes on top of it.
 */
const STRIP_CONTENT = 84;

/** The half height, as a share of the screen's height. */
const HALF_FRACTION = 0.5;

/** An iOS presentation detent, as `@expo/ui` takes one. */
export type SheetDetent = { height: number } | { fraction: number };

/** The sheet's detents, smallest first: the strip (with the home indicator's room), and half the screen. */
export function sheetDetents(
  bottomInset: number,
): readonly [SheetDetent, SheetDetent] {
  return [{ height: STRIP_CONTENT + bottomInset }, { fraction: HALF_FRACTION }];
}

/** Whether a detent the system reports is the strip's. */
export function isStripDetent(
  detent: r<SheetDetent> | "medium" | "large",
): boolean {
  return typeof detent === "object" && "height" in detent;
}

/**
 * How far up from the screen's bottom the sheet reaches at its strip or half
 * height: what the timeline pads below its content and lifts a message above.
 */
export function sheetHeight(
  collapsed: boolean,
  screen: r<{ height: number }>,
  bottomInset: number,
): number {
  return collapsed
    ? STRIP_CONTENT + bottomInset
    : Math.round(screen.height * HALF_FRACTION);
}
