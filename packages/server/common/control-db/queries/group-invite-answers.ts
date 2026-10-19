import type {
  DeclineInvitationResult,
  GroupsPage,
  JoinGroupResult,
  ReceivedInvitationsResult,
} from "@common/contracts/http/groups";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import type { Clock } from "@server/common/platform/clock";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { commitGroupJoin, type JoinCredential } from "./group-join";
import type { GroupProvisioning } from "./group-provisioning";

/**
 * Who answers an invite: the signed-in person and the address they signed in with. Only a verified address is
 * matched (C137), so nobody reaches another person's invites by typing their address into a sign-up form.
 */
export type InvitationRecipient = { email: string; emailVerified: boolean };

/** The address invites are matched to, as invites store it (`InvitationEmail`), or null when it is not verified. */
function matchedEmail(recipient: r<InvitationRecipient>): string | null {
  return recipient.emailVerified ? recipient.email.trim().toLowerCase() : null;
}

/** An invite still waiting for its answer, of a Space that is paid and can admit people; SQL over `invitation`. */
function waiting(now: number) {
  return sql<boolean>`invitation.consumed_at IS NULL AND invitation.revoked_at IS NULL
    AND invitation.declined_at IS NULL AND invitation.expires_at > ${now}
    AND groups.status IN ('provisioning', 'active') AND groups.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM entitlements WHERE entitlements.group_id = groups.id AND entitlements.active = 1)`;
}

/**
 * One page of the invites waiting for the signed-in person, newest first (C137): matched to their verified address,
 * for Spaces that are paid and that they are not in yet. An invite to a Space that is not paid now waits unseen and
 * shows once its plan is active again, as the owner asked ("on plan activation … everyone will receive the invite").
 */
export async function listReceivedInvitations(
  control: ControlDb,
  actor: string,
  recipient: r<InvitationRecipient>,
  page: r<GroupsPage>,
  now: number,
): Promise<ReceivedInvitationsResult> {
  const email = matchedEmail(recipient);
  if (email === null) return { kind: "listed", items: [], next: null };
  const after = page.after;
  const rows = await control.db
    .selectFrom("group_invitations as invitation")
    .innerJoin("groups", "groups.id", "invitation.group_id")
    .leftJoin("user as inviter", "inviter.id", "invitation.invited_by")
    .select([
      "invitation.id",
      "invitation.group_id",
      "invitation.role",
      "invitation.expires_at",
      "groups.name",
      "inviter.name as inviter_name",
    ])
    .where("invitation.email", "=", email)
    .where(waiting(now))
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM group_members
        WHERE group_members.group_id = groups.id AND group_members.tenant_id = ${actor})`,
    )
    .$if(after !== undefined, (query) =>
      query.where("invitation.id", "<", after!),
    )
    .orderBy("invitation.id", "desc")
    .limit(page.limit + 1)
    .execute();
  const items = rows.slice(0, page.limit);
  return {
    kind: "listed",
    items: items.map((row) => ({
      invitationId: row.id,
      groupId: row.group_id,
      spaceName: row.name,
      invitedBy:
        row.inviter_name === null || row.inviter_name === ""
          ? null
          : row.inviter_name.slice(0, AUTH_NAME_MAX_LENGTH),
      role: row.role,
      expiresAt: row.expires_at,
    })),
    next: rows.length > page.limit ? items.at(-1)!.id : null,
  };
}

/** The credential an invite gives the person it was sent to, or why there is none. */
async function readInviteCredential(
  control: ControlDb,
  actor: string,
  email: string,
  invitationId: string,
  now: number,
): Promise<JoinCredential | JoinGroupResult> {
  const invitation = await control.db
    .selectFrom("group_invitations as invitation")
    .innerJoin("groups", "groups.id", "invitation.group_id")
    .select(["invitation.group_id", "invitation.role", "groups.access_epoch"])
    .where("invitation.id", "=", invitationId)
    .where("invitation.email", "=", email)
    .where(waiting(now))
    .executeTakeFirst();
  if (invitation === undefined) return { kind: "invalid_invitation" };
  const { group_id: groupId, access_epoch: epoch } = invitation;
  const admitted = sql<boolean>`EXISTS (SELECT 1 FROM group_invitations AS invitation
    JOIN groups ON groups.id = invitation.group_id
    WHERE invitation.id = ${invitationId} AND invitation.email = ${email}
      AND groups.access_epoch = ${epoch} AND ${waiting(now)})`;
  return {
    groupId,
    epoch,
    role: invitation.role,
    admitted,
    spend: (available) =>
      sql`UPDATE group_invitations SET consumed_by = ${actor}, consumed_at = ${now}
        WHERE id = ${invitationId} AND ${admitted} AND ${available}`,
    spent: sql<boolean>`EXISTS (SELECT 1 FROM group_invitations
      WHERE id = ${invitationId} AND consumed_by = ${actor} AND consumed_at = ${now} AND revoked_at IS NULL)`,
  };
}

/**
 * Accepts an invite for the person it was sent to: the same join as a link's (`commitGroupJoin`), so a full Space
 * (`seat_limit`, C134) refuses it without spending it, and a race with a revoke or a second device is decided in
 * the join's batch.
 */
export function acceptInvitation(
  control: ControlDb,
  actor: string,
  recipient: r<InvitationRecipient>,
  invitationId: string,
  clock: Clock,
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  const email = matchedEmail(recipient);
  return commitGroupJoin(
    control,
    actor,
    (now) =>
      email === null
        ? Promise.resolve({ kind: "invalid_invitation" as const })
        : readInviteCredential(control, actor, email, invitationId, now),
    clock,
    requiredSchemaVersion,
    provisioning,
    signal,
  );
}

/** Declines an invite for the person it was sent to; the owner can invite the address again later. */
export function declineInvitation(
  control: ControlDb,
  recipient: r<InvitationRecipient>,
  invitationId: string,
  now: number,
  signal: AbortSignal,
): Promise<DeclineInvitationResult> {
  const email = matchedEmail(recipient);
  if (email === null) return Promise.resolve({ kind: "invalid_invitation" });
  return control.withWriteRetry(async () => {
    const results = await control.batch([
      control.db
        .updateTable("group_invitations")
        .set({ declined_at: now })
        .where("id", "=", invitationId)
        .where("email", "=", email)
        .where("consumed_at", "is", null)
        .where("revoked_at", "is", null)
        .where("declined_at", "is", null)
        .where("expires_at", ">", now),
      control.db
        .selectFrom("group_invitations")
        .select("declined_at")
        .where("id", "=", invitationId)
        .where("email", "=", email),
    ]);
    if (results[0]!.rowsAffected > 0) return { kind: "declined" };
    return results[1]!.rows[0]?.declined_at != null
      ? { kind: "existing" }
      : { kind: "invalid_invitation" };
  }, signal);
}
