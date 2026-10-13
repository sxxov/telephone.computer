import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { readGroupsPage, readSelectionPage, type GroupsPage } from "./requests";
import type { SelectionCursor } from "./routes";
import type { SelectionPage } from "./selection";

/** Paid group data is cached per signed-in account. */
export const groupKeys = {
  all: ["groups"] as const,
  account: (userId: string) => ["groups", userId] as const,
  list: (userId: string) => ["groups", userId, "list"] as const,
  selection: (userId: string, groupId: string) =>
    ["groups", userId, "selection", groupId] as const,
};

function signedIn(client: ApiClient | null): ApiClient {
  if (client === null) throw new Error("Paid groups need a signed-in account");
  return client;
}

/**
 * The paid groups this account belongs to, a page at a time. Without an
 * account the query stays disabled.
 */
export function groupsQuery(client: ApiClient | null, userId: string) {
  return infiniteQueryOptions({
    queryKey: groupKeys.list(userId),
    queryFn: ({ pageParam, signal }) =>
      readGroupsPage(signedIn(client), pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<GroupsPage>) => last.next,
  });
}

/**
 * A paid group's selection. Every page after the first is read at the first
 * page's access epoch, so a change while paging shows as a conflict.
 */
export function selectionQuery(
  client: ApiClient,
  userId: string,
  groupId: string,
) {
  return infiniteQueryOptions({
    queryKey: groupKeys.selection(userId, groupId),
    queryFn: ({ pageParam, signal }) =>
      readSelectionPage(client, groupId, pageParam, signal),
    initialPageParam: null as SelectionCursor | null,
    getNextPageParam: (last: r<SelectionPage>): SelectionCursor | null =>
      last.kind === "selection" && last.next !== null
        ? { after: last.next, accessEpoch: last.accessEpoch }
        : null,
  });
}
