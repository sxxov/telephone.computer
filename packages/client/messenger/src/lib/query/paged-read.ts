/**
 * What a read of one list, a page at a time, is doing, in words every list
 * shares. The decisions here are plain functions of a query's result, so the
 * hook that applies them (`usePagedRead`) stays a few lines.
 */

/** The parts of an infinite query's result a paged read is made from. */
type PagedQuery = {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly isFetchingNextPage: boolean;
  readonly isFetchNextPageError: boolean;
  readonly hasNextPage: boolean;
  fetchNextPage(): Promise<unknown>;
  refetch(): Promise<unknown>;
};

/**
 * `pending` before the first page is in, `failed` when it could not be read,
 * `empty` for a read with no rows, else `ready`. Rows in hand are kept when a
 * later page fails, so a failure with rows is `ready` (see `PagedRead.failed`).
 */
export type PagedState = "pending" | "failed" | "empty" | "ready";

export function pagedState(
  query: r<Pick<PagedQuery, "isPending" | "isError">>,
  count: number,
): PagedState {
  if (query.isPending) return "pending";
  if (query.isError && count === 0) return "failed";
  return count === 0 ? "empty" : "ready";
}

/** Reading on without being asked: every page, or pages until the rows satisfy a count or a test. */
export type Drain<T> =
  "all" | { readonly until: number | ((items: readonly T[]) => boolean) };

/** Whether a drain still wants pages, given the rows read so far. */
export function drainWants<T>(
  drain: Drain<T> | undefined,
  items: readonly T[],
): boolean {
  if (drain === undefined) return false;
  if (drain === "all") return true;
  return typeof drain.until === "number"
    ? items.length < drain.until
    : !drain.until(items);
}

/** What a read does next without being asked. */
type PagedStep = "wait" | "reset" | "fetch";

/**
 * Nothing while a read is in flight. An access change (`reset`) starts the
 * read again from its first page, so pages of two epochs never mix. A failed
 * read is not asked again by itself (`retry` is the person's), and no more
 * pages are read than a drain wants.
 */
export function pagedStep(
  query: r<Pick<PagedQuery, "isError" | "isFetching" | "hasNextPage">>,
  want: r<{ reset: boolean; more: boolean }>,
): PagedStep {
  if (query.isFetching) return "wait";
  if (want.reset) return "reset";
  return want.more && query.hasNextPage && !query.isError ? "fetch" : "wait";
}

/** The next page, unless one is on its way or there is none. */
export function loadNext(query: r<PagedQuery>): void {
  if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
}

/**
 * Asks again: the page that failed when a later page was the one that
 * failed (the pages before it stay), else the whole read.
 */
export function retryRead(query: r<PagedQuery>): void {
  if (query.isFetchNextPageError) void query.fetchNextPage();
  else void query.refetch();
}
