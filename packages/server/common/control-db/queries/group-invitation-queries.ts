import type {
  GroupsPage,
  InviteMembers,
  JoinGroup,
} from "@common/contracts/http/groups";
import type { Clock } from "@server/common/platform/clock";
import type { ControlDb } from "../client";
import {
  acceptInvitation,
  declineInvitation,
  listReceivedInvitations,
  type InvitationRecipient,
} from "./group-invite-answers";
import {
  inviteMembers,
  joinGroup,
  listGroupInvitations,
  revokeInvite,
  type InviteEmails,
} from "./group-invites";
import type { GroupProvisioning } from "./group-provisioning";
import type { GroupPolicy } from "./groups";

/**
 * The invite and join queries of `createGroupQueries` (C137): the owner invites addresses, lists and revokes
 * them; the invitee lists, accepts or declines the invites for their sign-in address; anyone joins by a link.
 */
export function createInvitationQueries(
  control: ControlDb,
  clock: Clock,
  policy: r<GroupPolicy>,
  provisioning: r<GroupProvisioning>,
  inviteEmails: r<InviteEmails> | null,
) {
  return {
    invite: (
      actor: string,
      groupId: string,
      input: r<InviteMembers>,
      signal: AbortSignal,
    ) =>
      inviteMembers(
        control,
        actor,
        groupId,
        input,
        clock.now(),
        policy.invitationTtlMs,
        inviteEmails,
        signal,
      ),
    listInvitations: (actor: string, groupId: string, page: r<GroupsPage>) =>
      listGroupInvitations(control, actor, groupId, page, clock.now()),
    receivedInvitations: (
      actor: string,
      recipient: r<InvitationRecipient>,
      page: r<GroupsPage>,
    ) => listReceivedInvitations(control, actor, recipient, page, clock.now()),
    acceptInvitation: (
      actor: string,
      recipient: r<InvitationRecipient>,
      invitationId: string,
      signal: AbortSignal,
    ) =>
      acceptInvitation(
        control,
        actor,
        recipient,
        invitationId,
        clock,
        policy.requiredSchemaVersion,
        provisioning,
        signal,
      ),
    declineInvitation: (
      recipient: r<InvitationRecipient>,
      invitationId: string,
      signal: AbortSignal,
    ) =>
      declineInvitation(control, recipient, invitationId, clock.now(), signal),
    /** Joins by an invite link's token. */
    join: (actor: string, input: r<JoinGroup>, signal: AbortSignal) =>
      joinGroup(
        control,
        actor,
        input,
        clock,
        policy.requiredSchemaVersion,
        provisioning,
        signal,
      ),
    revokeInvite: (
      actor: string,
      groupId: string,
      invitationId: string,
      signal: AbortSignal,
    ) =>
      revokeInvite(control, actor, groupId, invitationId, clock.now(), signal),
  };
}
