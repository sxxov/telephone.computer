import { ROWS_PER_PAGE } from "../../../../limits";

/** The window of `total` rows drawn after `pages` pages: its size, and whether more follow. */
export function windowOf(
  total: number,
  pages: number,
): { shown: number; more: boolean } {
  const shown = Math.min(total, pages * ROWS_PER_PAGE);
  return { shown, more: shown < total };
}
