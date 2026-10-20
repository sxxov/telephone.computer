import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
  type UseInfiniteQueryOptions,
} from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import {
  drainWants,
  loadNext,
  pagedState,
  pagedStep,
  retryRead,
  type Drain,
  type PagedState,
} from "./paged-read";

export type { Drain };

/** How a page's rows are taken, and when the read reads on or starts again by itself. */
type PagedReadSpec<TPage, TItem> = {
  /**
   * The rows a page holds (none for a page that says something else, such as
   * "access changed"). It runs once per change of the pages, so it must not
   * read anything that changes between renders: derive from `items` instead.
   */
  readonly pick: (page: r<TPage>) => readonly TItem[];
  /** Read on as each page arrives: `"all"`, or until a count of rows or a test of them is met. */
  readonly drain?: Drain<TItem> | undefined;
  /** Whether the pages read so far say access changed: the read then starts again from its first page. */
  readonly resetOn?: ((pages: readonly r<TPage>[]) => boolean) | undefined;
};

/** A list read a page at a time, in the shape every list screen needs. */
export type PagedRead<TPage, TItem> = {
  readonly items: readonly TItem[];
  /** The pages as the read returned them, for a caller that reads more than rows from them. */
  readonly pages: readonly r<TPage>[];
  readonly state: PagedState;
  /** A read failed, even when earlier pages are in hand. */
  readonly failed: boolean;
  /** What the failed read threw, for the screen that words a failure by its kind; null while none failed. */
  readonly error: Error | null;
  /** Further pages exist (none while an access change is starting the read again). */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  /** The rows are those of the read before, shown while the next one loads. */
  readonly placeholder: boolean;
  /** The next page, unless one is coming or there is none. */
  loadMore(): void;
  /** Asks again for what failed. */
  retry(): void;
};

const NO_PAGES: readonly never[] = [];

/**
 * One list read a page at a time: its rows, what it is doing, and how to read
 * on. Pass the query's options (`enabled` included) as `useInfiniteQuery`
 * takes them; a read that is not enabled stays `pending` until it is.
 */
export function usePagedRead<
  TPage,
  TItem,
  TPageParam,
  TKey extends QueryKey = QueryKey,
>(
  options: re<
    UseInfiniteQueryOptions<
      TPage,
      Error,
      InfiniteData<TPage, unknown>,
      TKey,
      TPageParam
    >
  >,
  spec: r<PagedReadSpec<TPage, TItem>>,
): PagedRead<TPage, TItem> {
  const cache = useQueryClient();
  // TanStack takes its options as a mutable type but only reads them.
  const query = useInfiniteQuery(
    options as UseInfiniteQueryOptions<
      TPage,
      Error,
      InfiniteData<TPage, unknown>,
      TKey,
      TPageParam
    >,
  );
  const data = query.data;
  // The same pages, read only: nothing here or in a caller writes them.
  const pages = (data?.pages ?? NO_PAGES) as readonly r<TPage>[];
  const items = useMemo(() => pages.flatMap(spec.pick), [data]);
  const reset = useMemo(() => spec.resetOn?.(pages) ?? false, [data]);
  const step = pagedStep(query, {
    reset,
    more: drainWants(spec.drain, items),
  });
  useEffect(() => {
    if (step === "reset")
      void cache.resetQueries({ queryKey: options.queryKey });
    else if (step === "fetch") void query.fetchNextPage();
  }, [step, data]);
  return {
    items,
    pages,
    state: pagedState(query, items.length),
    failed: query.isError,
    error: query.error,
    hasMore: query.hasNextPage && !reset,
    loadingMore: query.isFetchingNextPage,
    placeholder: query.isPlaceholderData,
    loadMore: () => loadNext(query),
    retry: () => retryRead(query),
  };
}
