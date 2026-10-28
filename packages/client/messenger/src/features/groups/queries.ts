import { infiniteQueryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import type { MembersPage } from "./members";
import {
  readGroupsPage,
  readInviteLinksPage,
  readMembersPage,
  readSelectionPage,
  type GroupsPage,
  type InviteLinksPage,
} from "./requests";
import type { SelectionCursor } from "./routes";
import type { SelectionPage } from "./selection";
import { ACCOUNT_STALE_MS } from "../../limits";

/** Paid group data is cached per signed-in account. */
export const groupKeys = {
  all: ["groups"] as const,
  account: (userId: string) => ["groups", userId] as const,
  list: (userId: string) => ["groups", userId, "list"] as const,
  selection: (userId: string, groupId: string) =>
    ["groups", userId, "selection", groupId] as const,
  members: (userId: string, groupId: string) =>
    ["groups", userId, "members", groupId] as const,
  inviteLinks: (userId: string, groupId: string) =>
    ["groups", userId, "invite-links", groupId] as const,
  invitations: (userId: string, groupId: string) =>
    ["groups", userId, "invitations", groupId] as const,
  received: (userId: string) => ["groups", userId, "received"] as const,
  subscriptions: (userId: string) =>
    ["groups", userId, "subscriptions"] as const,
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
    staleTime: ACCOUNT_STALE_MS,
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<GroupsPage>) => last.next,
  });
}

/**
 * A paid group's selection. Every page after the first is read at the first
 * page's access epoch, so a change while paging shows as a conflict. Without
 * an account the query stays disabled.
 */
export function selectionQuery(
  client: ApiClient | null,
  userId: string,
  groupId: string,
) {
  return infiniteQueryOptions({
    queryKey: groupKeys.selection(userId, groupId),
    queryFn: ({ pageParam, signal }) =>
      readSelectionPage(signedIn(client), groupId, pageParam, signal),
    initialPageParam: null as SelectionCursor | null,
    getNextPageParam: (last: r<SelectionPage>): SelectionCursor | null =>
      last.kind === "selection" && last.next !== null
        ? { after: last.next, accessEpoch: last.accessEpoch }
        : null,
  });
}

/**
 * A paid group's members, newest first. The cursor binds the access epoch,
 * so a membership change while paging answers `access_changed`.
 */
export function membersQuery(
  client: ApiClient,
  userId: string,
  groupId: string,
) {
  return infiniteQueryOptions({
    queryKey: groupKeys.members(userId, groupId),
    queryFn: ({ pageParam, signal }) =>
      readMembersPage(client, groupId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<MembersPage>) =>
      last.kind === "members" ? last.next : null,
  });
}

/**
 * A paid group's invite links that can still admit people, newest first. A
 * feed entry naming the group reads them again, so a link another admin made
 * or revoked shows here.
 */
export function inviteLinksQuery(
  client: ApiClient,
  userId: string,
  groupId: string,
) {
  return infiniteQueryOptions({
    queryKey: groupKeys.inviteLinks(userId, groupId),
    queryFn: ({ pageParam, signal }) =>
      readInviteLinksPage(client, groupId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<InviteLinksPage>) =>
      last.kind === "listed" ? last.next : null,
  });
}
