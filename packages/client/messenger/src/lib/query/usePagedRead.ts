import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
  type UseInfiniteQueryOptions,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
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
  /** A failed first read is being asked again: it stays failed, with its error, until it answers. */
  readonly retrying: boolean;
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
 * Whether a first read that failed is being asked again, and the error it failed with. The read then stays a failed one
 * until it answers, with its error held, so the group that has just said it could not read keeps its row, its reason
 * and its Try again on screen and does not collapse or grow placeholders back (TanStack calls the retry pending again
 * and forgets the error); a different read (another key) starts over.
 */
function useRetrying(
  key: readonly unknown[],
  query: r<{ isPending: boolean; isError: boolean; error: Error | null }>,
  count: number,
): { retrying: boolean; error: Error | null } {
  const text = JSON.stringify(key);
  const seen = useRef<{ text: string; failed: boolean; error: Error | null }>({
    text,
    failed: false,
    error: null,
  });
  if (seen.current.text !== text)
    seen.current = { text, failed: false, error: null };
  if (query.isError && count === 0) {
    seen.current.failed = true;
    seen.current.error = query.error;
  } else if (!query.isPending && !query.isError) seen.current.failed = false;
  const retrying = seen.current.failed && query.isPending;
  return { retrying, error: retrying ? seen.current.error : query.error };
}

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
  const { retrying, error } = useRetrying(
    options.queryKey,
    query,
    items.length,
  );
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
    state: retrying ? "failed" : pagedState(query, items.length),
    failed: query.isError || retrying,
    error,
    retrying,
    hasMore: query.hasNextPage && !reset,
    loadingMore: query.isFetchingNextPage,
    placeholder: query.isPlaceholderData,
    loadMore: () => loadNext(query),
    retry: () => retryRead(query),
  };
}
