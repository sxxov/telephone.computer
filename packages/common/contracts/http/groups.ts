import { type } from "arktype";
import {
  AUTH_NAME_MAX_LENGTH,
  GROUP_CREATE_CHATS_MAX,
  GROUP_INVITATION_EMAIL_MAX_LENGTH,
  GROUP_INVITE_BATCH_MAX,
  GROUP_NAME_MAX_LENGTH,
  GROUP_PAGE_DEFAULT,
  GROUP_PAGE_MAX,
} from "../limits";
import { CanonicalUtcInstant } from "../memory";
import { PlanId } from "../plans";
import { ChatKey } from "../primitives";
import {
  MAX_OPAQUE_ID_LENGTH,
  OpaqueId,
  SafeNonnegativeRevision,
} from "../source";
import { HexSha256 } from "../upload";
import { GroupIconRead } from "./group-icons";

const PageLimit = type("string.numeric.parse").narrow(
  (value) => Number.isInteger(value) && value >= 1 && value <= GROUP_PAGE_MAX,
);
const PageEpoch = type("string.numeric.parse").narrow(
  (value) => Number.isSafeInteger(value) && value >= 0,
);
const Role = type("'owner' | 'admin' | 'member'");
const AssignableRole = type("'admin' | 'member'");
const GroupStatus = type("'provisioning' | 'active' | 'paused' | 'expired'");
export const InvitationToken = type("string").matching(/^[A-Za-z0-9_-]{43}$/);
const MemberStatus = type("'ready' | 'provisioning' | 'failed'");

// The server writes `${accessEpoch}.${joinedAt}.${memberTenantId}`; clients
// pass it back unread. Two safe integers of at most 16 digits and an id.
const MEMBER_CURSOR = /^(0|[1-9]\d{0,15})\.(0|[1-9]\d{0,15})\.([^]+)$/;
const MemberCursor = type("string")
  .atMostLength(34 + MAX_OPAQUE_ID_LENGTH)
  .matching(MEMBER_CURSOR);
const ParsedMemberCursor = MemberCursor.pipe((text, context) => {
  const [, epoch, joined, memberTenantId] = MEMBER_CURSOR.exec(text)!;
  const accessEpoch = Number(epoch);
  const joinedAt = Number(joined);
  if (
    !Number.isSafeInteger(accessEpoch) ||
    !Number.isSafeInteger(joinedAt) ||
    !OpaqueId.allows(memberTenantId)
  )
    return context.error("a member cursor");
  return { accessEpoch, joinedAt, memberTenantId };
});

export const GroupParams = type({ "+": "reject", groupId: OpaqueId });
export const MemberParams = GroupParams.merge({ memberTenantId: OpaqueId });
export const InvitationParams = GroupParams.merge({ invitationId: OpaqueId });
export const AssignmentParams = GroupParams.merge({ chatKey: ChatKey });
export const EmptyGroupAction = type({ "+": "reject" });

export const GroupsPage = type({
  "+": "reject",
  "after?": OpaqueId,
  limit: PageLimit.default(String(GROUP_PAGE_DEFAULT)),
});
export type GroupsPage = typeof GroupsPage.infer;

export const SelectionPage = type({
  "+": "reject",
  "after?": ChatKey,
  "expectedAccessEpoch?": PageEpoch,
  limit: PageLimit.default(String(GROUP_PAGE_DEFAULT)),
}).narrow(
  (page) => page.after === undefined || page.expectedAccessEpoch !== undefined,
);
export type SelectionPage = typeof SelectionPage.infer;

/** A page of members, newest first; the cursor binds the access epoch. */
export const MembersPage = type({
  "+": "reject",
  "cursor?": ParsedMemberCursor,
  limit: PageLimit.default(String(GROUP_PAGE_DEFAULT)),
});
export type MembersPage = typeof MembersPage.infer;

// The server writes `${accessEpoch}.${sentAt}.${targetKey}.${scope}`, where scope binds the
// group, chat and range the cursor was issued for; clients pass it back unread (S12).
const REPLYABLE_CURSOR =
  /^(0|[1-9]\d{0,15})\.(0|[1-9]\d{0,15})\.([0-9a-f]{64})\.([0-9a-f]{16})$/;
const ReplyableCursor = type("string").matching(REPLYABLE_CURSOR);
const ParsedReplyableCursor = ReplyableCursor.pipe((text, context) => {
  const [, epoch, sent, targetKey, scope] = REPLYABLE_CURSOR.exec(text)!;
  const accessEpoch = Number(epoch);
  const sentAt = Number(sent);
  if (!Number.isSafeInteger(accessEpoch) || !Number.isSafeInteger(sentAt))
    return context.error("a replyable cursor");
  return { accessEpoch, sentAt, targetKey: targetKey!, scope: scope! };
});

/**
 * A page of one chat's replyable targets sent in the half-open UTC range
 * [from, to), oldest first (S01). The cursor binds the access epoch and the
 * query it continues.
 */
export const ReplyablePage = type({
  "+": "reject",
  chatKey: ChatKey,
  from: CanonicalUtcInstant,
  to: CanonicalUtcInstant,
  "cursor?": ParsedReplyableCursor,
  limit: PageLimit.default(String(GROUP_PAGE_DEFAULT)),
}).narrow((page) => page.from < page.to);
export type ReplyablePage = typeof ReplyablePage.infer;

const ExplicitChats = type({
  "+": "reject",
  mode: "'explicit'",
  chatKeys: ChatKey.array()
    .atLeastLength(1)
    .atMostLength(GROUP_CREATE_CHATS_MAX),
}).narrow(
  (selection) => new Set(selection.chatKeys).size === selection.chatKeys.length,
);

/**
 * The chats a new Space starts with, in the request that creates it (C131): every chat, now and linked
 * later, or the listed chats, which the app registered first. The Space and its selection commit in one batch.
 */
export const InitialSelection = type({ "+": "reject", mode: "'all'" }).or(
  ExplicitChats,
);
export type InitialSelection = typeof InitialSelection.infer;

export const CreateGroup = type({
  "+": "reject",
  operationId: OpaqueId,
  name: type("string > 0").atMostLength(GROUP_NAME_MAX_LENGTH).matching(/\S/),
  // Absent, the Space starts with no chats and the assignment routes add them.
  "selection?": InitialSelection,
});
export type CreateGroup = typeof CreateGroup.infer;

/**
 * An invited person's address, normalised once here (trimmed, lower case), so the invite and the invitee's
 * sign-in email compare as the same text (C137).
 */
export const InvitationEmail = type("string")
  .pipe((text) => text.trim().toLowerCase())
  .to(type("string.email").atMostLength(GROUP_INVITATION_EMAIL_MAX_LENGTH));

/**
 * `POST /v2/groups/{groupId}/invitations`, the owner or an admin: invites each address to the Space (C137). The
 * invite is matched to the address the invitee signs in with and shows in their app; no email is sent. Inviting
 * an address again renews its invite.
 */
export const InviteMembers = type({
  "+": "reject",
  emails: InvitationEmail.array()
    .atLeastLength(1)
    .atMostLength(GROUP_INVITE_BATCH_MAX),
  role: AssignableRole,
});
export type InviteMembers = typeof InviteMembers.infer;
/** `POST /v2/groups/join`: the token of a Space invite link (`group-invite-links.ts`). */
export const JoinGroup = type({ "+": "reject", token: InvitationToken });
export type JoinGroup = typeof JoinGroup.infer;
export const ChangeMemberRole = type({ "+": "reject", role: AssignableRole });
export const SetMemberRole = ChangeMemberRole.merge({
  memberTenantId: OpaqueId,
});
export type SetMemberRole = typeof SetMemberRole.infer;
export const SetSelectionMode = type({
  "+": "reject",
  mode: "'all' | 'explicit'",
  expectedAccessEpoch: SafeNonnegativeRevision,
});
export type SetSelectionMode = typeof SetSelectionMode.infer;

export const ListGroupsResult = type({
  "+": "reject",
  kind: "'listed'",
  items: type({
    "+": "reject",
    groupId: OpaqueId,
    name: "string",
    status: GroupStatus,
    role: Role,
    accessEpoch: SafeNonnegativeRevision,
    // The Space's icon, or `null`; absent from a server that predates icons.
    "icon?": GroupIconRead.or("null"),
    // How many members the Space has beyond its plan's seats (C134), 0 when within them: after a downgrade the
    // owner sees a banner while this is above 0. Absent from a server that predates seat limits.
    "overSeats?": SafeNonnegativeRevision,
    // The plan of the Space's entitlement terms (C134), whoever funds it, so the app names a Space on an operator's
    // grant, which has no store subscription to read it from; null for a group with no entitlement. Absent from a
    // server that predates it.
    "plan?": PlanId.or("null"),
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: OpaqueId.or("null"),
});
export type ListGroupsResult = typeof ListGroupsResult.infer;

export const CreateGroupResult = type({
  "+": "reject",
  kind: "'created' | 'existing'",
  groupId: OpaqueId,
  status: GroupStatus,
  accessEpoch: SafeNonnegativeRevision,
}).or({
  "+": "reject",
  kind: "'entitlement_required' | 'operation_conflict' | 'capacity_exhausted' | 'unknown_chat'",
});
export type CreateGroupResult = typeof CreateGroupResult.infer;

/**
 * `seat_limit` (C134): the Space's members, its owner included, already fill the seats of its plan, so no more
 * people can be invited or join until one leaves, is removed, or the plan is upgraded. Pending invites hold no
 * seat: accepting one takes a seat and checks again.
 */
export const InviteMembersResult = type({
  "+": "reject",
  kind: "'invited'",
  invitations: type({
    "+": "reject",
    invitationId: OpaqueId,
    email: "string",
    expiresAt: SafeNonnegativeRevision,
  })
    .array()
    .atMostLength(GROUP_INVITE_BATCH_MAX),
})
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'seat_limit'" });
export type InviteMembersResult = typeof InviteMembersResult.infer;

/**
 * `GET /v2/groups/{groupId}/invitations`, the owner or an admin: the Space's invites nobody has answered yet that
 * have not expired or been revoked, newest first. `next` continues the list.
 */
export const ListGroupInvitationsResult = type({
  "+": "reject",
  kind: "'listed'",
  items: type({
    "+": "reject",
    invitationId: OpaqueId,
    email: "string",
    role: AssignableRole,
    expiresAt: SafeNonnegativeRevision,
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: OpaqueId.or("null"),
}).or({ "+": "reject", kind: "'not_authorized'" });
export type ListGroupInvitationsResult =
  typeof ListGroupInvitationsResult.infer;

/**
 * `GET /v2/groups/invitations`: the invites waiting for the signed-in person, matched to their verified sign-in
 * email, newest first, for Spaces that are paid and that they are not in yet (C137). An unverified address has
 * none. `next` continues the list.
 */
export const ReceivedInvitationsResult = type({
  "+": "reject",
  kind: "'listed'",
  items: type({
    "+": "reject",
    invitationId: OpaqueId,
    groupId: OpaqueId,
    spaceName: "string",
    invitedBy: type("string").atMostLength(AUTH_NAME_MAX_LENGTH).or("null"),
    role: AssignableRole,
    expiresAt: SafeNonnegativeRevision,
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: OpaqueId.or("null"),
});
export type ReceivedInvitationsResult = typeof ReceivedInvitationsResult.infer;

/** `POST /v2/groups/invitations/{invitationId}/accept` and `…/decline`, by the person invited. */
export const ReceivedInvitationParams = type({
  "+": "reject",
  invitationId: OpaqueId,
});

/**
 * Declining an invite: `declined`, or `existing` when it was declined already. `invalid_invitation`: there is no
 * waiting invite of that id for this person's address.
 */
export const DeclineInvitationResult = type({
  "+": "reject",
  kind: "'declined'",
})
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'existing'" })
  .or({ "+": "reject", kind: "'invalid_invitation'" });
export type DeclineInvitationResult = typeof DeclineInvitationResult.infer;

/** Joining by a link, or accepting an invite (`POST /v2/groups/invitations/{invitationId}/accept`). */
export const JoinGroupResult = type({
  "+": "reject",
  kind: "'joined' | 'existing'",
  groupId: OpaqueId,
  accessEpoch: SafeNonnegativeRevision,
})
  .or({ "+": "reject", kind: "'invalid_invitation' | 'capacity_exhausted'" })
  // The Space is full (see `InviteMembersResult`); the credential is not spent.
  .or({ "+": "reject", kind: "'seat_limit'" });
export type JoinGroupResult = typeof JoinGroupResult.infer;

export const RevokeInviteResult = type({
  "+": "reject",
  kind: "'revoked' | 'existing' | 'not_authorized'",
});
export type RevokeInviteResult = typeof RevokeInviteResult.infer;
export const MembershipChangeResult = type({
  "+": "reject",
  kind: "'changed' | 'existing'",
  accessEpoch: SafeNonnegativeRevision,
}).or({ "+": "reject", kind: "'not_authorized'" });
export type MembershipChangeResult = typeof MembershipChangeResult.infer;

/**
 * `DELETE /v2/groups/{groupId}`, the owner only: `deleted` ends the group for
 * every member at once, and its server state is then disposed of; `existing`
 * means the owner already deleted it. Owner memories are never touched.
 */
export const DeleteGroupResult = type({ "+": "reject", kind: "'deleted'" })
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'existing'" })
  .or({ "+": "reject", kind: "'not_authorized'" });
export type DeleteGroupResult = typeof DeleteGroupResult.infer;

export const AssignmentChangeResult = type({
  "+": "reject",
  kind: "'changed' | 'existing'",
  accessEpoch: SafeNonnegativeRevision,
}).or({
  "+": "reject",
  kind: "'not_authorized' | 'unknown_chat' | 'conflict'",
});
export type AssignmentChangeResult = typeof AssignmentChangeResult.infer;

export const ReadSelectionResult = type({
  "+": "reject",
  kind: "'selection'",
  mode: "'all' | 'explicit'",
  accessEpoch: SafeNonnegativeRevision,
  items: type({ "+": "reject", chatKey: ChatKey })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: ChatKey.or("null"),
}).or({ "+": "reject", kind: "'not_authorized' | 'conflict'" });
export type ReadSelectionResult = typeof ReadSelectionResult.infer;

/**
 * Members with their roles and readiness: `provisioning` until the member's
 * memory database is ready, `failed` when provisioning gave up.
 */
export const ListMembersResult = type({
  "+": "reject",
  kind: "'members'",
  accessEpoch: SafeNonnegativeRevision,
  items: type({
    "+": "reject",
    memberTenantId: OpaqueId,
    name: type("string").atMostLength(AUTH_NAME_MAX_LENGTH).or("null"),
    role: Role,
    status: MemberStatus,
    joinedAt: SafeNonnegativeRevision,
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: MemberCursor.or("null"),
}).or({ "+": "reject", kind: "'not_authorized' | 'access_changed'" });
export type ListMembersResult = typeof ListMembersResult.infer;

/**
 * One chat's replyable targets (S01, S02) and how far its windows have been
 * processed (S11): a message sent at or before `processedThroughAt` that is
 * not listed needs no reply; a later one may not be classified yet. The
 * watermark is null before any window of the chat was processed.
 */
export const ListReplyableResult = type({
  "+": "reject",
  kind: "'replyable'",
  accessEpoch: SafeNonnegativeRevision,
  items: type({
    "+": "reject",
    targetKey: HexSha256,
    sourceMessageId: OpaqueId,
    sentAt: CanonicalUtcInstant,
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: ReplyableCursor.or("null"),
  watermark: type({
    "+": "reject",
    processedThroughAt: CanonicalUtcInstant,
  }).or("null"),
})
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'access_changed'" });
export type ListReplyableResult = typeof ListReplyableResult.infer;

export const InvalidGroupRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidGroupRequest = typeof InvalidGroupRequest.infer;
