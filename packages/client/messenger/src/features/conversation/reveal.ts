import type { HoldTarget } from "./hold";

/**
 * The list's offset, which the reveal reads and moves when it scrolls: the
 * anchor's own geometry, so the scroll is counted before its event arrives.
 */
type Place = { offset: number };

/**
 * How many commits a revealed row is watched for. A row that has just grown
 * (Android's selection mode puts the reactions over the selected message, in
 * its row) is measured a commit or two later, and only then is its top known.
 */
const WATCH = 4;

/**
 * Brings a row whose top is above the list's top into view (AD4-19): the list
 * scrolls to the row's top, so what the row grew above its message (the
 * reactions of Android's selection mode) shows with it. A row that shows
 * whole, or one the list cannot place yet, is left where it is.
 */
export function revealer(
  place: wr<Place>,
  list: () => r<HoldTarget> | null,
  busy: () => boolean,
) {
  let watching: { index: number; owed: number } | null = null;
  const check = () => {
    const to = list();
    if (watching === null || to === null || busy()) return;
    const row = to.getLayout(watching.index);
    if (row === undefined) return;
    const top = to.getFirstItemOffset() + row.y;
    watching.owed -= 1;
    if (watching.owed <= 0) watching = null;
    if (top < place.offset - 1) {
      place.offset = Math.max(0, top);
      to.scrollToOffset({ offset: place.offset, animated: false });
    }
  };
  return {
    reveal: (index: number) => {
      watching = { index, owed: WATCH };
      check();
    },
    committed: check,
  };
}
