import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import type { ReadyAccount } from "../groups/api";
import {
  assignmentList,
  memoryList,
  type MemoryRow,
  type PagedList,
} from "./history";
import {
  assignmentsQuery,
  groupMemoriesQuery,
  memoryKeys,
  ownerMemoriesQuery,
} from "./queries";
import { searchMemories, type SharedAssignment } from "./requests";

/** What a browser list screen needs: its rows or state, and how to read on. */
export type BrowserList<T> = {
  readonly list: PagedList<T>;
  readonly failed: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  retry(): void;
};

/** The parts of an infinite query a browser list reads. */
type InfiniteRead = {
  isError: boolean;
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage(): Promise<unknown>;
  refetch(): Promise<unknown>;
};

/**
 * A list read a page at a time as it scrolls. An access change while paging
 * starts it again from its first page (P3-05), so pages of two epochs never mix.
 */
function useBrowserList<T>(
  query: r<InfiniteRead>,
  list: r<PagedList<T>>,
  queryKey: readonly unknown[],
): BrowserList<T> {
  const cache = useQueryClient();
  const { isFetching } = query;
  useEffect(() => {
    if (list.kind === "changed" && !isFetching)
      void cache.resetQueries({ queryKey });
  }, [list.kind, isFetching]);
  return {
    list: list as PagedList<T>,
    failed: query.isError,
    hasMore: query.hasNextPage && list.kind === "ready",
    loadingMore: query.isFetchingNextPage,
    loadMore: () => {
      if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
    },
    retry: () => void query.refetch(),
  };
}

export function useOwnerMemories(
  account: ReadyAccount,
  chatKey: string,
): BrowserList<MemoryRow> {
  const options = ownerMemoriesQuery(
    account.api.client,
    account.userId,
    chatKey,
  );
  const query = useInfiniteQuery(options);
  const pages = query.data?.pages;
  const list = useMemo(() => memoryList(pages), [pages]);
  return useBrowserList(query, list, options.queryKey);
}

export function useAssignments(
  account: ReadyAccount,
  groupId: string,
): BrowserList<SharedAssignment> {
  const options = assignmentsQuery(account.api.client, account.userId, groupId);
  const query = useInfiniteQuery(options);
  const pages = query.data?.pages;
  const list = useMemo(() => assignmentList(pages), [pages]);
  return useBrowserList(query, list, options.queryKey);
}

export function useGroupMemories(
  account: ReadyAccount,
  scope: r<{ groupId: string; assignmentId: string }>,
): BrowserList<MemoryRow> {
  const options = groupMemoriesQuery(account.api.client, account.userId, scope);
  const query = useInfiniteQuery(options);
  const pages = query.data?.pages;
  const list = useMemo(() => memoryList(pages), [pages]);
  return useBrowserList(query, list, options.queryKey);
}

/** The caller's active memories of one chat matching submitted text; idle while it is empty. */
export function useMemorySearch(
  account: ReadyAccount,
  chatKey: string,
  text: string,
) {
  const query = useQuery({
    queryKey: memoryKeys.search(account.userId, chatKey, text),
    queryFn: ({ signal }) =>
      searchMemories(account.api.client, chatKey, text, signal),
    enabled: text !== "",
  });
  return {
    rows: query.data ?? null,
    searching: query.isFetching,
    failed: query.isError,
    retry: () => void query.refetch(),
  };
}
