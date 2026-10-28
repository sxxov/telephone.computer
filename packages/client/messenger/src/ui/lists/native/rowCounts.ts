/**
 * How many rows each native group had when it last answered (OWN-6, T13): the
 * next time that group's first page is read, its placeholders number as many,
 * so the rows that arrive take their places and nothing below the group moves.
 * Kept for the session; a screen that keeps the count longer passes it as the
 * skeleton's `rows`, which this only overrides once it has seen the real one.
 */
const counts = new Map<string, number>();

/** The most placeholders a group draws: about a screen of rows, however long the list it read is. */
const MOST = 8;

/**
 * The rows the group `name` last had in this session, or `fallback` when it has not answered yet. A group that answered
 * with none has a count of 0, which is not the `"unknown"` of a group that never answered.
 */
export function lastRowCount(
  name: string | undefined,
  fallback: number | "unknown",
): number | "unknown" {
  return (name === undefined ? undefined : counts.get(name)) ?? fallback;
}

/** The group `name` answered with `count` rows. */
export function rememberRowCount(
  name: string | undefined,
  count: number,
): void {
  if (name !== undefined) counts.set(name, Math.min(count, MOST));
}
