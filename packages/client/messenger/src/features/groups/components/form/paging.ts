/**
 * How many rows of a long list a native form draws at first, and adds with
 * each page. A form builds a view for every row it is given, so a list of
 * thousands of chats is drawn a window at a time: iOS asks for the next window
 * as the last row scrolls into view, and Android, whose list reports no
 * scrolling to the app, from a "Show more" row. This is a drawing window, not
 * a limit: every row can be reached.
 */
const ROWS_PER_PAGE = 100;

/** The window of `total` rows drawn after `pages` pages: its size, and whether more follow. */
export function windowOf(
  total: number,
  pages: number,
): { shown: number; more: boolean } {
  const shown = Math.min(total, pages * ROWS_PER_PAGE);
  return { shown, more: shown < total };
}
