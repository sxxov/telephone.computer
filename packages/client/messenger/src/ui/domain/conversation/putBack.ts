/**
 * How far the offset must fall in one scroll event, from the end of a list that is held there, to be the system's and not a
 * finger's: iOS takes the bar's inset (over 100 pt) off the offset in one step when the inset reaches a list that scrolled to
 * its end before its screen was in a window. A finger moves a list by a fraction of this in one event.
 */
const SYSTEM_DROP = 48;

/**
 * Where a list held at its end goes back to, on the scroll view's own thread, when its offset falls from `before` to
 * `current`: to `before`, when the list was at its end and fell by more than a finger does in one event; else nowhere.
 */
export function putBackTo(
  held: r<{ pinned: boolean; end: number }>,
  before: number | null,
  current: number,
): number | null {
  "worklet";
  if (!held.pinned || before === null || held.end <= 0) return null;
  return before >= held.end - 1 && before - current > SYSTEM_DROP
    ? before
    : null;
}
