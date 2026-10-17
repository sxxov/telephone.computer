import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo } from "react";
import { AppState } from "react-native";
import type { ReadyAccount } from "../groups/api";
import {
  combineSources,
  sourceChunks,
  type MessageMemories,
  type SourcesRead,
} from "./actions";
import {
  assignmentList,
  memoryList,
  type MemoryRow,
  type PagedList,
} from "./history";
import {
  assignmentsQuery,
  clearProgressQuery,
  groupMemoriesQuery,
  memoriesForMessagesQuery,
  rereadClearsOnFocus,
  rereadClearsOnForeground,
} from "./queries";
import {
  clearAndRefresh,
  deleteMemoryAndRefresh,
  refreshMemories,
} from "./refresh";
import type { SharedAssignment } from "./requests";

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

/**
 * The valid memories citing each of the given messages of one chat: the
 * caller's own and those shared through a workspace (P3-17). Pass the rows on
 * screen; each message with a memory has an entry, the rest have none. While
 * the rows change the previous answer stays, so the indicators do not blink.
 */
export function useMemoriesForMessages(
  account: ReadyAccount,
  chatKey: string,
  sourceMessageIds: readonly string[],
): {
  readonly byMessage: ReadonlyMap<string, MessageMemories>;
  /** Other members' memories were not all read; the counts are never too high. */
  readonly partial: boolean;
  readonly pending: boolean;
  readonly failed: boolean;
  retry(): void;
} {
  const key = sourceMessageIds.join("\n");
  const chunks = useMemo(() => sourceChunks(sourceMessageIds), [key]);
  const results = useQueries({
    queries: chunks.map((ids: readonly string[]) => ({
      ...memoriesForMessagesQuery(
        account.api.client,
        account.userId,
        chatKey,
        ids,
      ),
      placeholderData: keepPreviousData,
    })),
  });
  const combined = combineSources(
    results.map((result) => result.data as SourcesRead | undefined),
  );
  return {
    byMessage: combined.byMessage,
    partial: combined.partial,
    pending: results.some((result) => result.isPending),
    failed: combined.unavailable || results.some((result) => result.isError),
    retry: () => {
      for (const result of results) void result.refetch();
    },
  };
}

/**
 * Deletes one of the caller's own memories; the memory lists, searches,
 * indicators and suggestions that showed it are read again. The memory stays
 * in history as invalidated.
 */
export function useDeleteMemory(account: ReadyAccount) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (memoryId: string) =>
      deleteMemoryAndRefresh(
        account.api.client,
        cache,
        account.userId,
        memoryId,
      ),
  });
}

/**
 * Starts clearing every valid memory of one of the caller's chats. The server
 * does it in batches, so its `jobId` goes to `useClearMemoriesProgress`.
 */
export function useClearChatMemories(account: ReadyAccount) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (chatKey: string) =>
      clearAndRefresh(account.api.client, cache, account.userId, chatKey),
  });
}

/**
 * How far a clear got: read when it starts and again on events until it ends,
 * never on a timer. The events are a sync status hint, the screen coming into
 * focus and the app returning to the foreground; the server's own finish
 * reaches the phone no other way (the change feed has no entry for it). The
 * memory screens are read again as it ends, since its batches removed them as
 * they ran.
 */
export function useClearMemoriesProgress(
  account: ReadyAccount,
  jobId: string | null,
) {
  const cache = useQueryClient();
  const query = useQuery({
    ...clearProgressQuery(account.api.client, account.userId, jobId ?? ""),
    enabled: jobId !== null,
  });
  const done = query.data?.kind === "status" && query.data.state === "done";
  useEffect(() => {
    if (done) void refreshMemories(cache, account.userId);
  }, [done]);
  useFocusEffect(
    useCallback(rereadClearsOnFocus(cache, jobId), [cache, jobId]),
  );
  useEffect(
    () =>
      jobId === null ? undefined : rereadClearsOnForeground(AppState, cache),
    [cache, jobId],
  );
  return {
    progress: query.data ?? null,
    failed: query.isError,
  };
}
