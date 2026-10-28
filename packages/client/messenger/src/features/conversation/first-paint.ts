import { useEffect, useRef, useState } from "react";
import { FIRST_PAINT_BUDGET_MS } from "../../limits";
import { systemTimers, type Timers } from "../../timers";

/**
 * Whether the timeline may be drawn (OWN-6): its first page is in and every other read its first paint holds has
 * answered, or the budget for them has run out. Once drawn it stays drawn, whatever is read again after.
 */
function firstPaintReady(
  input: r<{
    page: boolean;
    rest: readonly boolean[];
    late: boolean;
    drawn: boolean;
  }>,
): boolean {
  if (input.drawn) return true;
  return input.page && (input.late || input.rest.every(Boolean));
}

/**
 * The timeline's first paint (`firstPaintReady`): `page` is the first page read, `rest` what else its first paint holds
 * (names, reactions, marks, the groups' places). The budget starts when the page arrives.
 */
export function useFirstPaint(
  page: boolean,
  rest: readonly boolean[],
  timers: r<Timers> = systemTimers,
): boolean {
  const [late, setLate] = useState(false);
  const drawn = useRef(false);
  useEffect(() => {
    if (!page) return;
    return timers.after(FIRST_PAINT_BUDGET_MS, () => setLate(true));
  }, [page, timers]);
  const ready = firstPaintReady({ page, rest, late, drawn: drawn.current });
  drawn.current = ready;
  return ready;
}
