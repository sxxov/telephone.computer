import {
  infiniteQueryOptions,
  queryOptions,
  type QueryClient,
} from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import {
  onStartAndForeground,
  type AppStateEvents,
} from "../../api/foreground";
import { MEMORY_SOURCES_STALE_MS } from "../../limits";
import {
  readClearProgress,
  readMemoriesBySources,
  type ClearProgress,
} from "./actions";
import {
  readAssignments,
  readGroupMemories,
  type AssignmentsPage,
  type MemoryPage,
} from "./requests";
import { readMemory, searchMemories, type FoundPage } from "./search-requests";

export const memoryKeys = {
  /** Everything the user's memory screens cached. */
  all: (userId: string) => ["memories", userId] as const,
  /** The memories citing a set of messages of one chat (P3-17). */
  sources: (
    userId: string,
    chatKey: string,
    sourceMessageIds: readonly string[],
  ) => ["memories", userId, "sources", chatKey, ...sourceMessageIds] as const,
  /** How far a clear of a chat's memories got. */
  clear: (userId: string, jobId: string) =>
    ["memories", userId, "clear", jobId] as const,
  /**
   * The memories Search found for typed text (the newest while it is empty), across the person's chats and
   * Spaces or in one chat.
   */
  found: (userId: string, chatKey: string | null, text: string) =>
    ["memories", userId, "found", chatKey ?? "", text] as const,
  /** One memory read by id, under the member that owns it (empty for the person's own). */
  one: (userId: string, memoryId: string, owner: string | null) =>
    ["memories", userId, "one", memoryId, owner ?? ""] as const,
  assignments: (userId: string, groupId: string) =>
    ["memories", userId, "group", groupId] as const,
  group: (userId: string, groupId: string, assignmentId: string) =>
    ["memories", userId, "group", groupId, assignmentId] as const,
};

function nextCursor(last: r<{ kind: string; next?: string | null }>) {
  return last.next ?? null;
}

/** The chats members share with a group, a page at a time, under one access epoch. */
export function assignmentsQuery(
  client: ApiClient,
  userId: string,
  groupId: string,
) {
  return infiniteQueryOptions({
    queryKey: memoryKeys.assignments(userId, groupId),
    queryFn: ({ pageParam, signal }): Promise<AssignmentsPage> =>
      readAssignments(client, groupId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursor,
  });
}

/** One shared assignment's memories, a page at a time, under one access epoch. */
export function groupMemoriesQuery(
  client: ApiClient,
  userId: string,
  scope: r<{ groupId: string; assignmentId: string }>,
) {
  return infiniteQueryOptions({
    queryKey: memoryKeys.group(userId, scope.groupId, scope.assignmentId),
    queryFn: ({ pageParam, signal }): Promise<MemoryPage> =>
      readGroupMemories(
        client,
        scope.groupId,
        scope.assignmentId,
        pageParam,
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursor,
  });
}

/** The valid memories citing each of up to one request's worth of messages of one chat. */
export function memoriesForMessagesQuery(
  client: ApiClient,
  userId: string,
  chatKey: string,
  sourceMessageIds: readonly string[],
) {
  return queryOptions({
    queryKey: memoryKeys.sources(userId, chatKey, sourceMessageIds),
    queryFn: ({ signal }) =>
      readMemoriesBySources(client, chatKey, sourceMessageIds, signal),
    staleTime: MEMORY_SOURCES_STALE_MS,
  });
}

/**
 * How far a clear got. Nothing polls it: the read is made when the clear
 * starts, and again on events, until it ends. Those are a sync status hint
 * (`invalidatePendingClears`), the screen coming into focus
 * (`rereadClearsOnFocus`), the app returning to the foreground
 * (`rereadClearsOnForeground`) and the change feed's entry that the server
 * finished the clear (`clearedMemoryReads`, P3-23).
 */
export function clearProgressQuery(
  client: ApiClient,
  userId: string,
  jobId: string,
) {
  return queryOptions({
    queryKey: memoryKeys.clear(userId, jobId),
    queryFn: ({ signal }) => readClearProgress(client, jobId, signal),
    staleTime: Infinity,
  });
}

/** Whether a read of a clear is final: the clear is done, failed or gone. */
function clearEnded(data: r<ClearProgress> | undefined): boolean {
  return (
    data !== undefined && (data.kind !== "status" || data.state !== "pending")
  );
}

/** A cached query as TanStack hands it to a predicate: its key and what it last read. */
type CachedQuery = r<{
  queryKey: readonly unknown[];
  state: { data: unknown };
}>;

/** Whether the query is a read of a clear that has not ended (a finished one has nothing more to say). */
function isPendingClear(query: CachedQuery): boolean {
  return (
    query.queryKey[0] === "memories" &&
    query.queryKey[2] === "clear" &&
    !clearEnded(query.state.data as ClearProgress | undefined)
  );
}

/**
 * A sync status hint reaches the phone while the app is open: the clears that
 * are still pending are read again, and no others (the same hint
 * `invalidateRememberRequests` answers; there is no timer).
 */
export function invalidatePendingClears(cache: QueryClient): Promise<void> {
  // A read already on its way is let finish: several events at once ask for one read.
  return cache.invalidateQueries(
    { predicate: isPendingClear },
    { cancelRefetch: false },
  );
}

/**
 * The predicate of the cached memory reads that a finished clear leaves stale (P3-23), from what the change
 * feed said:
 * - `chatKeys`, the person's own chats: reads of those chats (the memories of their messages, searches in
 *   them), searches across chats, Space lists and single memories (which carry no chat), and the clears
 *   still pending, one of which is the clear that finished;
 * - `shared`, members' chats shared with a Space the person is in: every read except clears, since the entry
 *   names the Space and never the member's chat, so a read of any chat may show those memories.
 */
export function clearedMemoryReads(
  userId: string,
  cleared: r<{ chatKeys: ReadonlySet<string>; shared: boolean }>,
): (query: CachedQuery) => boolean {
  return (query) => {
    const key = query.queryKey;
    if (key[0] !== "memories" || key[1] !== userId) return false;
    if (key[2] === "clear")
      return cleared.chatKeys.size > 0 && isPendingClear(query);
    if (cleared.shared) return true;
    const chat = key[3];
    if (key[2] === "sources")
      return typeof chat === "string" && cleared.chatKeys.has(chat);
    if (key[2] === "found")
      return (
        chat === "" || (typeof chat === "string" && cleared.chatKeys.has(chat))
      );
    return true;
  };
}

/**
 * What a screen that shows a clear's progress does when it comes into focus
 * (for `useFocusEffect`): the pending clear is read again, since it may have
 * finished while another screen was on top. A screen with no clear to show
 * (`jobId` null) reads nothing.
 */
export function rereadClearsOnFocus(
  cache: QueryClient,
  jobId: string | null,
): () => undefined {
  return () => {
    if (jobId !== null) void invalidatePendingClears(cache);
    return undefined;
  };
}

/**
 * Reads the pending clears again now and each time the app returns to the
 * foreground, where the server may have finished them while the phone was
 * away. Returns the function that stops it.
 */
export function rereadClearsOnForeground(
  appState: AppStateEvents,
  cache: QueryClient,
): () => void {
  return onStartAndForeground(appState, () => {
    void invalidatePendingClears(cache);
  });
}

/**
 * What Search finds across the person's chats and Spaces, a page at a time: the memories that best match the
 * submitted text, best first, or the newest while it is empty. Each page of a search is one request. Without a
 * client (signed out) it reads nothing.
 */
export function foundMemoriesQuery(
  client: ApiClient | null,
  userId: string,
  scope: r<{ chatKey: string | null }>,
  text: string,
) {
  return infiniteQueryOptions({
    queryKey: memoryKeys.found(userId, scope.chatKey, text),
    queryFn: async ({ pageParam, signal }): Promise<FoundPage> =>
      // Signed out there is nothing to read (the query is not enabled then either).
      client === null
        ? { kind: "unavailable" }
        : searchMemories(
            client,
            { text, chatKey: scope.chatKey, cursor: pageParam },
            signal,
          ),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<FoundPage>) =>
      last.kind === "memories" ? last.next : null,
  });
}

/** One memory with its citations, as the Sources sheet reads it. */
export function memoryByIdQuery(
  client: ApiClient,
  userId: string,
  memoryId: string,
  owner: string | null,
) {
  return queryOptions({
    queryKey: memoryKeys.one(userId, memoryId, owner),
    queryFn: ({ signal }) => readMemory(client, memoryId, owner, signal),
  });
}
