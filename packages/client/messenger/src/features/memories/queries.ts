import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import {
  readAssignments,
  readGroupMemories,
  readOwnerMemories,
  type AssignmentsPage,
  type MemoryPage,
} from "./requests";

export const memoryKeys = {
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
