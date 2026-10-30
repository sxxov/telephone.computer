/**
 * Which rows are new at the list's end: the rows that stand before every row the list already had (a send, a message that arrives),
 * never an older page at the far end, nor the rows of the first draw (`started` is false then). `seen` keeps each row's answer by key;
 * a row is new until it has entered once (the caller sets it false), so one that scrolls away and comes back does not enter again.
 * The rows come newest first.
 */
export function markFresh(
  seen: wr<Map<string, boolean>>,
  rows: readonly r<{ key: string }>[],
  started: boolean,
): void {
  let leading = started;
  for (const row of rows) {
    if (seen.has(row.key)) leading = false;
    else seen.set(row.key, leading);
  }
}
