import { type } from "arktype";
import { GROUP_PAGE_MAX } from "../limits";
import { OpaqueId, SafeNonnegativeRevision } from "../source";
import { GroupParams, InvitationToken } from "./groups";

export const InviteLinkParams = GroupParams.merge({ linkId: OpaqueId });

/**
 * `POST /v2/groups/{groupId}/invite-links`, the owner or an admin: a Space
 * invite link. Anyone holding `token` can join as a member until the link
 * expires, is revoked, or has admitted `maxUses` people. The server keeps
 * only a hash of the token, so this answer is the one time it is shown. `seat_limit`
 * (C134): the Space's members already fill its plan's seats, so a link could admit nobody.
 */
export const CreateInviteLinkResult = type({
  "+": "reject",
  kind: "'created'",
  linkId: OpaqueId,
  token: InvitationToken,
  expiresAt: SafeNonnegativeRevision,
  maxUses: SafeNonnegativeRevision,
})
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'seat_limit'" });
export type CreateInviteLinkResult = typeof CreateInviteLinkResult.infer;

/**
 * `GET /v2/groups/{groupId}/invite-links`, the owner or an admin: the links
 * that have not been revoked or expired, newest first, with how many people
 * each admitted. A link's token is never listed.
 */
export const ListInviteLinksResult = type({
  "+": "reject",
  kind: "'listed'",
  items: type({
    "+": "reject",
    linkId: OpaqueId,
    createdAt: SafeNonnegativeRevision,
    expiresAt: SafeNonnegativeRevision,
    maxUses: SafeNonnegativeRevision,
    uses: SafeNonnegativeRevision,
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: OpaqueId.or("null"),
}).or({ "+": "reject", kind: "'not_authorized'" });
export type ListInviteLinksResult = typeof ListInviteLinksResult.infer;
