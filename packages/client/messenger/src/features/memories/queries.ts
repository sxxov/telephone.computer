import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { CLEAR_STATUS_POLL_MS, MEMORY_SOURCES_STALE_MS } from "../../limits";
import { readClearProgress, readMemoriesBySources } from "./actions";
import {
  readAssignments,
  readGroupMemories,
  readOwnerMemories,
  type AssignmentsPage,
  type MemoryPage,
} from "./requests";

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
  owner: (userId: string, chatKey: string) =>
    ["memories", userId, "chat", chatKey] as const,
  search: (userId: string, chatKey: string, text: string) =>
    ["memories", userId, "search", chatKey, text] as const,
  assignments: (userId: string, groupId: string) =>
    ["memories", userId, "group", groupId] as const,
  group: (userId: string, groupId: string, assignmentId: string) =>
    ["memories", userId, "group", groupId, assignmentId] as const,
};

function nextCursor(last: r<{ kind: string; next?: string | null }>) {
  return last.next ?? null;
}

/** The caller's memories of one chat, newest first, a page at a time. */
export function ownerMemoriesQuery(
  client: ApiClient,
  userId: string,
  chatKey: string,
) {
  return infiniteQueryOptions({
    queryKey: memoryKeys.owner(userId, chatKey),
    queryFn: ({ pageParam, signal }): Promise<MemoryPage> =>
      readOwnerMemories(client, chatKey, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursor,
  });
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
