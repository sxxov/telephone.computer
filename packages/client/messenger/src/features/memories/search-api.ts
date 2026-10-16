import { useInfiniteQuery, useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  usePaidGroups,
  type PaidAccount,
  type ReadyAccount,
} from "../groups/api";
import type { GroupItem } from "../groups/requests";
import type { Selection } from "../groups/selection";
import { foundMemoriesQuery } from "./queries";
import {
  chatOfFound,
  memoryResultOf,
  type MemoryChat,
  type MemoryResult,
} from "./results";
import { spaceChatsQuery } from "./search-queries";
import type { FoundPage } from "./search-requests";
import { spaceNameOf, type SpaceChats } from "./spaces";

export type MemoryResults = {
  readonly results: readonly MemoryResult[];
  /** The first page is still being read. */
  readonly pending: boolean;
  /** A page could not be read; the pages before it are shown. */
  readonly failed: boolean;
  /** Other members' memories were not all read: what is shown is never wrong, only possibly short. */
  readonly partial: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  loadMore(): void;
  retry(): void;
};

/** Looks up the name of the Space a chat is in; null for a chat in none. */
export type SpaceNames = (chatKey: string) => string | null;

// Combined by TanStack, which keeps the result while the reads are the same.
function combineSelections(
  results: readonly { data: Selection | null | undefined }[],
): readonly (Selection | null)[] {
  return results.map(
    (result: r<{ data: Selection | null | undefined }>) => result.data ?? null,
  );
}

function useSelections(
  account: ReadyAccount | null,
  groups: readonly r<GroupItem>[],
): readonly (r<Selection> | null)[] {
  return useQueries({
    queries:
      account === null
        ? []
        : groups.map((group: r<GroupItem>) =>
            spaceChatsQuery(account.api.client, account.userId, group.groupId),
          ),
    combine: combineSelections,
  });
}

/**
 * Which Space each chat is in, for the Space name on a memory: the active
 * Spaces' chat selections, read once and kept with the group's own data.
 * Without a signed-in account there are no Spaces.
 */
export function useChatSpaces(paid: PaidAccount): SpaceNames {
  const groups = usePaidGroups(paid);
  const active = useMemo(
    () =>
      groups.items.filter((group: r<GroupItem>) => group.status === "active"),
    [groups.items],
  );
  const selections = useSelections(
    paid.kind === "ready" ? paid.account : null,
    active,
  );
  return useMemo(() => {
    const spaces: SpaceChats[] = active.map(
      (group: r<GroupItem>, index: number) => ({
        name: group.name,
        selection: selections[index] ?? null,
      }),
    );
    return (chatKey: string) => spaceNameOf(chatKey, spaces);
  }, [active, selections]);
}

/**
 * The person's memories and those shared with them through their Spaces that match the submitted text, best
 * first, or the newest while it is empty (P3-20). One request per page covers every chat and Space (or the
 * one chat, with a `chatKey`); `listed` names the chats this phone lists, so a result shows the chat as the
 * phone names it. Reads wait until `enabled`; without a signed-in account there is nothing to read.
 */
export function useMemoryResults(
  paid: PaidAccount,
  chatKey: string | null,
  text: string,
  enabled: boolean,
  listed: ReadonlyMap<string, r<MemoryChat>>,
): MemoryResults {
  const account = paid.kind === "ready" ? paid.account : null;
  const query = useInfiniteQuery({
    ...foundMemoriesQuery(
      account === null ? null : account.api.client,
      account === null ? "" : account.userId,
      { chatKey },
      text,
    ),
    enabled: enabled && account !== null,
  });
  const pages = query.data?.pages;
  const results = useMemo(
    () =>
      (pages ?? []).flatMap((page: r<FoundPage>) =>
        page.kind === "memories"
          ? page.items.flatMap((found): MemoryResult[] => {
              const result = memoryResultOf(found, chatOfFound(found, listed));
              return result === null ? [] : [result];
            })
          : [],
      ),
    [pages, listed],
  );
  const lastKind = pages?.at(-1)?.kind;
  return {
    results,
    pending: enabled && account !== null && query.isPending,
    failed:
      query.isError || (lastKind !== undefined && lastKind !== "memories"),
    partial:
      pages?.some(
        (page: r<FoundPage>) => page.kind === "memories" && page.partial,
      ) === true,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => {
      if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
    },
    retry: () => void query.refetch(),
  };
}
