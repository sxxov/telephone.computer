/** More of a list than its first page: asking for it, and whether that is under way. */
export type More = { readonly loading: boolean; readonly onLoad: () => void };

/** The parts of an infinite query that decide whether there is more to ask for. */
type Pages = {
  readonly hasNextPage: boolean;
  readonly isFetching: boolean;
  readonly fetchNextPage: () => Promise<unknown>;
};

/** The way to the next page of a read, or null when the last page is in. */
export function moreOf(pages: r<Pages>): More | null {
  return pages.hasNextPage
    ? { loading: pages.isFetching, onLoad: () => void pages.fetchNextPage() }
    : null;
}

/**
 * What the row at `index` of `count` does as the person scrolls: on iOS the
 * last row reads the next page when it comes into view (and not while a page
 * is coming), where Android, whose list reports no scrolling to the app, has a
 * "Show more" row instead. The row's props, which are none for any other row.
 */
export function readsMoreOnAppear(
  ios: boolean,
  index: number,
  count: number,
  more: r<More> | null,
): { onAppear?: () => void } {
  return ios && index === count - 1 && more !== null && !more.loading
    ? { onAppear: more.onLoad }
    : {};
}
