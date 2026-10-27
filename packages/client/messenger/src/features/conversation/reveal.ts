import type { HoldTarget } from "./hold";

/**
 * The list's offset, which the reveal reads and moves when it scrolls: the
 * anchor's own geometry, so the scroll is counted before its event arrives.
 */
type Place = { offset: number };

/**
 * How many commits and scroll events a revealed row is watched for. A row
 * that has just grown (Android's selection mode puts the reactions over the
 * selected message, in its row) is measured a commit or two later, and only
 * then is its top known; the list then keeps the message where it was by
 * scrolling the row's growth, which arrives as a scroll event of its own and
 * moves the row's top out of view after the commit that measured it. Each
 * of the two counts runs out on its own.
 */
const WATCH_COMMITS = 4;
const WATCH_EVENTS = 6;

type Watching = {
  index: number;
  /** The room kept between the list's top and the row's top. */
  gap: number;
  commits: number;
  events: number;
};

/**
 * Brings a row whose top is above the list's top, or closer to it than `gap`,
 * into view (AD4-19): the list scrolls so the row's top is `gap` below its own,
 * and what the row grew above its message (the reactions of Android's
 * selection mode) shows whole with it, after a reaction too. A row that shows
 * whole, or one the list cannot place yet, is left where it is. The row is
 * checked on each of the next commits and scroll events, since the list moves
 * under it as it settles, and no longer once the reader drags the list.
 */
export function revealer(
  place: wr<Place>,
  list: () => r<HoldTarget> | null,
  busy: () => boolean,
) {
  let watching: Watching | null = null;
  const check = () => {
    const to = list();
    if (watching === null || to === null || busy()) return;
    const row = to.getLayout(watching.index);
    if (row === undefined) return;
    const top = Math.max(0, to.getFirstItemOffset() + row.y - watching.gap);
    if (top < place.offset - 1) {
      place.offset = top;
      to.scrollToOffset({ offset: place.offset, animated: false });
    }
  };
  return {
    reveal: (index: number, gap: number) => {
      watching = { index, gap, commits: WATCH_COMMITS, events: WATCH_EVENTS };
      check();
    },
    committed: () => {
      if (watching === null || watching.commits <= 0) return;
      watching.commits -= 1;
      check();
    },
    scrolled: () => {
      if (watching === null || watching.events <= 0) return;
      watching.events -= 1;
      check();
    },
    /** The reader took the list: it is theirs. */
    cancel: () => {
      watching = null;
    },
  };
}
