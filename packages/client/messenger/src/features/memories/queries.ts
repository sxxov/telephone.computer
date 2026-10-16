import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { CLEAR_STATUS_POLL_MS, MEMORY_SOURCES_STALE_MS } from "../../limits";
import { readClearProgress, readMemoriesBySources } from "./actions";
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

/** How far a clear got; read again every few seconds until it ends. */
export function clearProgressQuery(
  client: ApiClient,
  userId: string,
  jobId: string,
) {
  return queryOptions({
    queryKey: memoryKeys.clear(userId, jobId),
    queryFn: ({ signal }) => readClearProgress(client, jobId, signal),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.kind === "status" && data.state === "pending"
        ? CLEAR_STATUS_POLL_MS
        : false;
    },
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
