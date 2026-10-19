import {
  SetGroupIcon,
  SetGroupIconResult,
} from "@common/contracts/http/group-icons";
import {
  CreateInviteLink,
  CreateInviteLinkResult,
  ListInviteLinksResult,
} from "@common/contracts/http/group-invite-links";
import {
  AssignmentChangeResult,
  ChangeMemberRole,
  CreateGroup,
  CreateGroupResult,
  DeleteGroupResult,
  DeclineInvitationResult,
  InviteMembers,
  InviteMembersResult,
  JoinGroup,
  JoinGroupResult,
  ListGroupsResult,
  ListMembersResult,
  ListReplyableResult,
  MembershipChangeResult,
  ReadSelectionResult,
  ListGroupInvitationsResult,
  ReceivedInvitationsResult,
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
  /** The owner or an admin invites addresses (C137); each invite shows in the app of whoever signs in with it. */
  invite: (groupId: string) =>
    route(
      "POST",
      `${groupPath(groupId)}/invitations`,
      InviteMembers,
      InviteMembersResult,
    ),
  /** A Space's invites nobody has answered yet, for its owner or an admin. */
  invitations: (groupId: string, after: string | null) =>
    route(
      "GET",
      `${groupPath(groupId)}/invitations${searchParams({
        limit: String(GROUP_PAGE_MAX),
        after: after ?? undefined,
      })}`,
      null,
      ListGroupInvitationsResult,
    ),
  /** The invites waiting for the signed-in person's address. */
  received: (after: string | null) =>
    route(
      "GET",
      `/v2/groups/invitations${searchParams({
        limit: String(GROUP_PAGE_MAX),
        after: after ?? undefined,
      })}`,
      null,
      ReceivedInvitationsResult,
    ),
  accept: (invitationId: string) =>
    route(
      "POST",
      `/v2/groups/invitations/${encodeURIComponent(OpaqueId.assert(invitationId))}/accept`,
      null,
      JoinGroupResult,
    ),
  decline: (invitationId: string) =>
    route(
      "POST",
      `/v2/groups/invitations/${encodeURIComponent(OpaqueId.assert(invitationId))}/decline`,
      null,
      DeclineInvitationResult,
    ),
  revokeInvite: (groupId: string, invitationId: string) =>
    route(
      "DELETE",
      `${groupPath(groupId)}/invitations/${encodeURIComponent(OpaqueId.assert(invitationId))}`,
      null,
      RevokeInviteResult,
    ),
  /** The owner or an admin makes a Space invite link, with a token the app made or one the server makes. */
  createInviteLink: (groupId: string) =>
    route(
      "POST",
      `${groupPath(groupId)}/invite-links`,
      CreateInviteLink,
      CreateInviteLinkResult,
    ),
  /** A page of the Space's links that can still admit people, newest first. */
  inviteLinks: (groupId: string, cursor: string | null) =>
    route(
      "GET",
      `${groupPath(groupId)}/invite-links${searchParams({
        limit: String(GROUP_PAGE_MAX),
        after: cursor ?? undefined,
      })}`,
      null,
      ListInviteLinksResult,
    ),
  revokeInviteLink: (groupId: string, linkId: string) =>
    route(
      "DELETE",
      `${groupPath(groupId)}/invite-links/${encodeURIComponent(OpaqueId.assert(linkId))}`,
      null,
      RevokeInviteResult,
    ),
  /** The owner sets the Space's preset icon, or takes it away. */
  setIcon: (groupId: string) =>
    route(
      "PUT",
      `${groupPath(groupId)}/icon`,
      SetGroupIcon,
      SetGroupIconResult,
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
