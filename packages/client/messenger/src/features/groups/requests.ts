import type {
  GroupIcon,
  SetGroupIconResult,
} from "@common/contracts/http/group-icons";
import type {
  CreateInviteLinkResult,
  ListInviteLinksResult,
} from "@common/contracts/http/group-invite-links";
import type {
  AssignmentChangeResult,
  CreateGroup,
  CreateGroupResult,
  DeleteGroupResult,
  InviteMember,
  InviteMemberResult,
  JoinGroupResult,
  ListGroupsResult,
  MembershipChangeResult,
  RevokeInviteResult,
} from "@common/contracts/http/groups";
import type { Type } from "arktype";
import { ApiError, type ApiClient, type ApiRoute } from "../../api/client";
import type { Member, MembersPage } from "./members";
import { groupRoutes, type SelectionCursor } from "./routes";
import type { SelectionChange, SelectionPage } from "./selection";

/** A group call the session could not make; the API events handle both. */
export class GroupSessionError extends Error {
  readonly kind: "unauthenticated" | "upgrade_required";

  constructor(kind: GroupSessionError["kind"]) {
    super(`Group request ${kind}`);
    this.name = "GroupSessionError";
    this.kind = kind;
  }
}

/** Calls one route and returns its body; an answer the app cannot use throws. */
export async function call<Req, Res extends Type>(
  client: ApiClient,
  route: ApiRoute<Req, Res>,
  body: unknown,
  signal?: AbortSignal,
): Promise<Res["infer"]> {
  const result = await client.call(route, body, signal);
  switch (result.kind) {
    case "response":
      return result.body;
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
    case "upgrade_required":
      throw new GroupSessionError(result.kind);
  }
}

export type GroupItem = ListGroupsResult["items"][number];
export type GroupsPage = { items: readonly GroupItem[]; next: string | null };

/** One page of the paid groups this account belongs to. */
export async function readGroupsPage(
  client: ApiClient,
  after: string | null,
  signal?: AbortSignal,
): Promise<GroupsPage> {
  const body = await call(client, groupRoutes.list(after), undefined, signal);
  // Declared fields only: the cache keeps no field this app did not read.
  return {
    items: body.items.map((item: r<GroupItem>) => ({
      groupId: item.groupId,
      name: item.name,
      status: item.status,
      role: item.role,
      accessEpoch: item.accessEpoch,
      icon:
        item.icon === undefined || item.icon === null
          ? null
          : { glyph: item.icon.glyph, color: item.icon.color },
      overSeats: item.overSeats ?? 0,
    })),
    next: body.next,
  };
}

/** One page of a paid group's selection, read at one access epoch. */
export async function readSelectionPage(
  client: ApiClient,
  groupId: string,
  cursor: r<SelectionCursor> | null,
  signal?: AbortSignal,
): Promise<SelectionPage> {
  const body = await call(
    client,
    groupRoutes.selection(groupId, cursor),
    undefined,
    signal,
  );
  if (body.kind !== "selection") return { kind: body.kind };
  return {
    kind: "selection",
    mode: body.mode,
    accessEpoch: body.accessEpoch,
    keys: body.items.map((item: r<{ chatKey: string }>) => item.chatKey),
    next: body.next,
  };
}

/** Applies one selection change; the server checks it against the epoch. */
export async function changeSelection(
  client: ApiClient,
  groupId: string,
  change: r<SelectionChange>,
): Promise<AssignmentChangeResult["kind"]> {
  const result =
    change.kind === "mode"
      ? await call(client, groupRoutes.mode(groupId), {
          mode: change.mode,
          expectedAccessEpoch: change.expectedAccessEpoch,
        })
      : await call(
          client,
          groupRoutes.assignment(
            groupId,
            change.chatKey,
            change.kind === "assign" ? "PUT" : "DELETE",
          ),
          undefined,
        );
  return result.kind;
}

/** Asks for a new paid group; the operation id makes a retry safe. */
export async function requestGroup(
  client: ApiClient,
  intent: r<CreateGroup>,
  signal?: AbortSignal,
): Promise<CreateGroupResult> {
  const body = await call(client, groupRoutes.create, intent, signal);
  return body.kind === "created" || body.kind === "existing"
    ? {
        kind: body.kind,
        groupId: body.groupId,
        status: body.status,
        accessEpoch: body.accessEpoch,
      }
    : { kind: body.kind };
}

/**
 * Joins with an invitation code or a Space invite link's token. The answer says
 * which Space it was, so the app can open it.
 */
export async function joinSpace(
  client: ApiClient,
  token: string,
): Promise<JoinGroupResult> {
  const body = await call(client, groupRoutes.join, { token });
  return body.kind === "joined" || body.kind === "existing"
    ? { kind: body.kind, groupId: body.groupId, accessEpoch: body.accessEpoch }
    : { kind: body.kind };
}

export async function joinGroup(
  client: ApiClient,
  token: string,
): Promise<JoinGroupResult["kind"]> {
  return (await joinSpace(client, token)).kind;
}

export type Invitation = Extract<InviteMemberResult, { kind: "invited" }>;

/** Invites one person by email; they join with the returned code. A Space whose plan has no seat left answers `seat_limit`. */
export async function inviteMember(
  client: ApiClient,
  groupId: string,
  input: r<InviteMember>,
  signal?: AbortSignal,
): Promise<Invitation | { kind: "not_authorized" | "seat_limit" }> {
  const body = await call(client, groupRoutes.invite(groupId), input, signal);
  return body.kind === "invited"
    ? {
        kind: "invited",
        invitationId: body.invitationId,
        token: body.token,
        expiresAt: body.expiresAt,
      }
    : { kind: body.kind };
}

export type InviteLink = Extract<CreateInviteLinkResult, { kind: "created" }>;

/** Makes a Space invite link; the token it carries is shown once and is never listed again. A full Space answers `seat_limit`. */
export async function createInviteLink(
  client: ApiClient,
  groupId: string,
  signal?: AbortSignal,
): Promise<InviteLink | { kind: "not_authorized" | "seat_limit" }> {
  const body = await call(
    client,
    groupRoutes.createInviteLink(groupId),
    undefined,
    signal,
  );
  return body.kind === "created"
    ? {
        kind: "created",
        linkId: body.linkId,
        token: body.token,
        expiresAt: body.expiresAt,
        maxUses: body.maxUses,
      }
    : { kind: body.kind };
}

/** One of a Space's links that can still admit people, with how many it admitted. */
export type ActiveLink = Extract<
  ListInviteLinksResult,
  { kind: "listed" }
>["items"][number];
export type InviteLinksPage =
  | { kind: "listed"; items: readonly ActiveLink[]; next: string | null }
  | { kind: "not_authorized" };

/** One page of a Space's active links, newest first. */
export async function readInviteLinksPage(
  client: ApiClient,
  groupId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<InviteLinksPage> {
  const body = await call(
    client,
    groupRoutes.inviteLinks(groupId, cursor),
    undefined,
    signal,
  );
  if (body.kind !== "listed") return { kind: body.kind };
  return {
    kind: "listed",
    items: body.items.map((item: r<ActiveLink>) => ({
      linkId: item.linkId,
      createdAt: item.createdAt,
      expiresAt: item.expiresAt,
      maxUses: item.maxUses,
      uses: item.uses,
    })),
    next: body.next,
  };
}

export async function revokeInviteLink(
  client: ApiClient,
  groupId: string,
  linkId: string,
): Promise<RevokeInviteResult["kind"]> {
  return (
    await call(client, groupRoutes.revokeInviteLink(groupId, linkId), undefined)
  ).kind;
}

/** Sets a Space's icon, or takes it away with `null`; only its owner may. */
export async function setGroupIcon(
  client: ApiClient,
  groupId: string,
  icon: r<GroupIcon> | null,
  signal?: AbortSignal,
): Promise<SetGroupIconResult["kind"]> {
  return (
    await call(
      client,
      groupRoutes.setIcon(groupId),
      {
        icon: icon === null ? null : { glyph: icon.glyph, color: icon.color },
      },
      signal,
    )
  ).kind;
}

export async function revokeInvitation(
  client: ApiClient,
  groupId: string,
  invitationId: string,
): Promise<RevokeInviteResult["kind"]> {
  return (
    await call(
      client,
      groupRoutes.revokeInvite(groupId, invitationId),
      undefined,
    )
  ).kind;
}

/** Deletes a paid group; only its owner may. */
export async function deleteGroup(
  client: ApiClient,
  groupId: string,
): Promise<DeleteGroupResult["kind"]> {
  return (await call(client, groupRoutes.remove(groupId), undefined)).kind;
}

export async function leaveGroup(
  client: ApiClient,
  groupId: string,
): Promise<MembershipChangeResult["kind"]> {
  return (await call(client, groupRoutes.leave(groupId), undefined)).kind;
}

/** One page of a paid group's members, newest first. */
export async function readMembersPage(
  client: ApiClient,
  groupId: string,
  cursor: string | null,
  signal?: AbortSignal,
): Promise<MembersPage> {
  const body = await call(
    client,
    groupRoutes.members(groupId, cursor),
    undefined,
    signal,
  );
  if (body.kind !== "members") return { kind: body.kind };
  return {
    kind: "members",
    accessEpoch: body.accessEpoch,
    items: body.items.map((item: r<Member>) => ({
      memberTenantId: item.memberTenantId,
      name: item.name,
      role: item.role,
      status: item.status,
      joinedAt: item.joinedAt,
    })),
    next: body.next,
  };
}

export async function removeMember(
  client: ApiClient,
  groupId: string,
  memberTenantId: string,
): Promise<MembershipChangeResult["kind"]> {
  return (
    await call(
      client,
      groupRoutes.removeMember(groupId, memberTenantId),
      undefined,
    )
  ).kind;
}

export async function setMemberRole(
  client: ApiClient,
  groupId: string,
  change: r<{ memberTenantId: string; role: "admin" | "member" }>,
): Promise<MembershipChangeResult["kind"]> {
  return (
    await call(client, groupRoutes.setRole(groupId, change.memberTenantId), {
      role: change.role,
    })
  ).kind;
}
