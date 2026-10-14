import {
  AssignmentChangeResult,
  ChangeMemberRole,
  CreateGroup,
  CreateGroupResult,
  DeleteGroupResult,
  InviteMember,
  InviteMemberResult,
  JoinGroup,
  JoinGroupResult,
  ListGroupsResult,
  ListMembersResult,
  ListReplyableResult,
  MembershipChangeResult,
  ReadSelectionResult,
  RevokeInviteResult,
  SetSelectionMode,
} from "@common/contracts/http/groups";
import { GROUP_PAGE_MAX } from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { OpaqueId } from "@common/contracts/source";
import type { Type } from "arktype";
import type { ApiRoute } from "../../api/client";

function route<Req, Res extends Type>(
  method: ApiRoute<Req, Res>["method"],
  path: string,
  request: Type<Req> | null,
  response: Res,
): ApiRoute<Req, Res> {
  return { method, path, request, response };
}

/** A paid group's path under `/v2/groups`. */
export function groupPath(groupId: string): string {
  return `/v2/groups/${encodeURIComponent(OpaqueId.assert(groupId))}`;
}

function member(groupId: string, memberTenantId: string): string {
  return `${groupPath(groupId)}/members/${encodeURIComponent(OpaqueId.assert(memberTenantId))}`;
}

/** A query string of the given parameters; undefined ones are left out. */
export function searchParams(
  params: r<Record<string, string | undefined>>,
): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params))
    if (value !== undefined) search.set(name, value);
  return `?${search.toString()}`;
}

/** One chat's messages sent in [from, to), as canonical UTC instants. */
export type ReplyableRange = { chatKey: string; from: string; to: string };

/** Where a selection read continues: after a key, at the epoch it began. */
export type SelectionCursor = { after: string; accessEpoch: number };

/** The P1-04 group routes (`/v2/groups`). */
export const groupRoutes = {
  list: (after: string | null) =>
    route(
      "GET",
      `/v2/groups${searchParams({ limit: String(GROUP_PAGE_MAX), after: after ?? undefined })}`,
      null,
      ListGroupsResult,
    ),
  create: route("POST", "/v2/groups", CreateGroup, CreateGroupResult),
  /** The owner deletes the group for every member (P3-14). */
  remove: (groupId: string) =>
    route("DELETE", groupPath(groupId), null, DeleteGroupResult),
  join: route("POST", "/v2/groups/join", JoinGroup, JoinGroupResult),
  selection: (groupId: string, cursor: r<SelectionCursor> | null) =>
    route(
      "GET",
      `${groupPath(groupId)}/selection${searchParams({
        limit: String(GROUP_PAGE_MAX),
        after: cursor?.after,
        expectedAccessEpoch:
          cursor === null ? undefined : String(cursor.accessEpoch),
      })}`,
      null,
      ReadSelectionResult,
    ),
  mode: (groupId: string) =>
    route(
      "PATCH",
      `${groupPath(groupId)}/selection`,
      SetSelectionMode,
      AssignmentChangeResult,
    ),
  assignment: (groupId: string, chatKey: string, method: "PUT" | "DELETE") =>
    route(
      method,
      `${groupPath(groupId)}/assignments/${ChatKey.assert(chatKey)}`,
      null,
      AssignmentChangeResult,
    ),
  invite: (groupId: string) =>
    route(
      "POST",
      `${groupPath(groupId)}/invitations`,
      InviteMember,
      InviteMemberResult,
    ),
  revokeInvite: (groupId: string, invitationId: string) =>
    route(
      "DELETE",
      `${groupPath(groupId)}/invitations/${encodeURIComponent(OpaqueId.assert(invitationId))}`,
      null,
      RevokeInviteResult,
    ),
  leave: (groupId: string) =>
    route("POST", `${groupPath(groupId)}/leave`, null, MembershipChangeResult),
  /** A page of members; the cursor came from the previous page. */
  members: (groupId: string, cursor: string | null) =>
    route(
      "GET",
      `${groupPath(groupId)}/members${searchParams({
        limit: String(GROUP_PAGE_MAX),
        cursor: cursor ?? undefined,
      })}`,
      null,
      ListMembersResult,
    ),
  /** A page of a chat's replyable targets (P2-06); the cursor came from the previous page. */
  replyable: (
    groupId: string,
    range: r<ReplyableRange>,
    cursor: string | null,
  ) =>
    route(
      "GET",
      `${groupPath(groupId)}/replyable${searchParams({
        chatKey: ChatKey.assert(range.chatKey),
        from: range.from,
        to: range.to,
        limit: String(GROUP_PAGE_MAX),
        cursor: cursor ?? undefined,
      })}`,
      null,
      ListReplyableResult,
    ),
  removeMember: (groupId: string, memberTenantId: string) =>
    route(
      "DELETE",
      member(groupId, memberTenantId),
      null,
      MembershipChangeResult,
    ),
  setRole: (groupId: string, memberTenantId: string) =>
    route(
      "PATCH",
      member(groupId, memberTenantId),
      ChangeMemberRole,
      MembershipChangeResult,
    ),
};
