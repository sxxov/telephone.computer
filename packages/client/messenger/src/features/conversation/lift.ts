import type { TimelineRow } from "./bubbles";
import type { SheetState } from "./reply-sheet";

/**
 * Where the timeline holds the message the reply sheet is up for (DR-17,
 * `fc25ec21`): the row it is, and how far above the list's bottom edge its
 * bottom sits, which is the top of the floating area the sheet is the top of
 * (`useFloatingLayout`'s `bottom`, where the newest message rests when the
 * list shows its end). The message itself floats there, lifted, with the
 * sheet under it: [message] --- [sheet].
 */
export type SheetLift = {
  /** The target's key: a lift for another message starts afresh. */
  key: string;
  /** The message's row in the timeline's rows. */
  index: number;
  /** From the list's bottom edge to where the message's bottom rests, with the keyboard down. */
  above: number;
  /** The room the sheet takes at the list's end (the dock's room once it has risen). */
  room: number;
};

/**
 * The lift the timeline holds now: none while the sheet is down or not yet
 * laid out (`shown`, the target whose sheet has measured itself, so `above`
 * already holds the sheet's height), or for a message older than the loaded
 * rows.
 */
/** The row of the message an open sheet is for, in the timeline's rows; null while no sheet is up, or for a message older than the loaded rows. */
export function sheetRow(
  rows: readonly r<TimelineRow>[],
  sheet: r<SheetState>,
): number | null {
  const { target } = sheet;
  if (target === null || !sheet.expanded) return null;
  const index = rows.findIndex(
    (row: r<TimelineRow>) =>
      row.kind === "message" && row.event.messageId === target.messageId,
  );
  return index < 0 ? null : index;
}

export function sheetLift(
  rows: readonly r<TimelineRow>[],
  sheet: r<SheetState>,
  shown: string | null,
  above: number,
  room: number,
): SheetLift | null {
  const { target } = sheet;
  const index = sheetRow(rows, sheet);
  if (target === null || shown !== target.targetKey || index === null)
    return null;
  return { key: target.targetKey, index, above, room };
}
