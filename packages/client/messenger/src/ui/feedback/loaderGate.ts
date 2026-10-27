/**
 * When a loader is shown (OWN-6, T13): not before the wait has lasted `showAfter`
 * (so a quick answer never flashes one), and once shown not hidden before it
 * has been up `minShown` (so it never flashes away). Pure, so the rule is
 * tested with a clock of its own.
 */
export type LoaderTimes = {
  /** When the wait began, or null while nothing is waited for. */
  busySince: number | null;
  /** When the loader came up, or null while it is not showing. */
  shownSince: number | null;
};

export type LoaderRule = { showAfter: number; minShown: number };

export type LoaderState = {
  visible: boolean;
  /** The times to carry to the next look. */
  times: LoaderTimes;
  /** Milliseconds until the answer could change with no other event, or null when only an event can change it. */
  recheckIn: number | null;
};

/** The loader's state at `now`, given when the wait began and when the loader came up, and whether it is waiting now. */
export function loaderState(
  busy: boolean,
  before: r<LoaderTimes>,
  now: number,
  rule: r<LoaderRule>,
): LoaderState {
  const busySince = busy ? (before.busySince ?? now) : null;
  let shownSince = before.shownSince;
  if (busySince !== null && shownSince === null) {
    if (now - busySince >= rule.showAfter) shownSince = now;
    else
      return {
        visible: false,
        times: { busySince, shownSince },
        recheckIn: rule.showAfter - (now - busySince),
      };
  }
  if (shownSince === null)
    return {
      visible: false,
      times: { busySince, shownSince },
      recheckIn: null,
    };
  if (busySince !== null)
    return {
      visible: true,
      times: { busySince, shownSince },
      recheckIn: null,
    };
  const left = rule.minShown - (now - shownSince);
  if (left > 0)
    return {
      visible: true,
      times: { busySince, shownSince },
      recheckIn: left,
    };
  return {
    visible: false,
    times: { busySince: null, shownSince: null },
    recheckIn: null,
  };
}
