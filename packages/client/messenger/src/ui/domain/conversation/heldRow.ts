import { useEffect, useLayoutEffect, useState } from "react";
import type { HeldPlace } from "./Held";
import type { TimelineAnchor } from "./timelineTypes";

/** Where a row stands in the hold: none while nothing is held; the row under the menu's lifted copy is hidden, so the message is drawn once. */
export function placeOf(
  held: number | null,
  hidden: number | null,
  index: number,
): HeldPlace {
  return (held !== null && index > held) || index === hidden
    ? "covered"
    : "none";
}

/**
 * The row hidden under the menu's lifted copy of the sheet's message: the sheet's row, from the sheet's first commit (the menu set the copy
 * before it), while the copy is up; null otherwise. The list leaving the screen lets the copy go, or it would stay over the next page.
 */
export function useHiddenRow(
  anchor: TimelineAnchor,
  sheetUp: boolean,
  row: number | null,
): number | null {
  const [copy, setCopy] = useState(false);
  useLayoutEffect(
    () => setCopy(sheetUp && anchor.copying()),
    [anchor, sheetUp],
  );
  useEffect(() => () => anchor.release(), [anchor]);
  return copy ? row : null;
}
