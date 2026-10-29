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

/** What the conversation has read, or is still reading, when it decides whether to draw (C146). */
export type ConversationReads = {
  readonly sendersPending: boolean;
  readonly quotesPending: boolean;
  /** The reactions and stars of the newest block have answered. */
  readonly reactionsRead: boolean;
  readonly memoriesPending: boolean;
  /** The inline groups' places (the replyable read) are still coming: never held for. A group's slots are in the first frame when the phone knows them (`knownTargets`), and one that arrives later grows in with the list's end held (`GrowIn`). */
  readonly groupsPending: boolean;
  /** The saved sends are still being read: never held for. A send still waiting from before is added at the end when it answers. */
  readonly sendsLoading: boolean;
};

/**
 * The reads the page's own first paint holds (OWN-6): the names, the quotes, the reactions and the memories of the newest block, within
 * the budget. The groups' places and the saved sends are not among them: holding the page for either brought back a page-wide skeleton
 * over messages the phone already has (C146, rounds 2 and 4), and a late group is made to move nothing instead.
 */
export function firstPaintHolds(reads: r<ConversationReads>): boolean[] {
  return [
    !reads.sendersPending,
    !reads.quotesPending,
    reads.reactionsRead,
    !reads.memoriesPending,
  ];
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
