import type {
  InviteMember,
  InviteMemberResult,
  JoinGroup,
  JoinGroupResult,
  RevokeInviteResult,
} from "@common/contracts/http/groups";
import { AppError } from "@server/common/platform/errors";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { commitGroupJoin, type JoinCredential } from "./group-join";
import { readLinkCredential } from "./group-link-join";
import { readGroupScope } from "./group-members";
import type { GroupProvisioning } from "./group-provisioning";
import { seatsFull, seatsOpen } from "./group-seats";
import { hashInviteToken, newInviteToken } from "./invite-tokens";

/**
 * Invites one person by email for the owner or an admin. A Space whose members already fill its plan's seats
 * (C134) invites nobody. The seat count is part of the insert, so a join or a downgrade between the read and the
 * insert is not missed. Pending invitations hold no seat: joining takes one, and checks the seats again.
 */
export function inviteMember(
  control: ControlDb,
  actor: string,
  groupId: string,
  input: r<InviteMember>,
  now: number,
  ttlMs: number,
  signal: AbortSignal,
): Promise<InviteMemberResult> {
  const invitationId = uuidv7();
  const token = newInviteToken();
  const tokenHash = hashInviteToken(token);
  const expiresAt = now + ttlMs;
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId);
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.status === "paused" ||
      scope.active !== 1 ||
      scope.role === "member" ||
      (input.role === "admin" && scope.role !== "owner")
    )
      return { kind: "not_authorized" };
    const result = await sql`INSERT INTO group_invitations
      (id, group_id, invited_by, email, role, token_hash, created_at, expires_at)
      SELECT ${invitationId}, ${groupId}, ${actor}, ${input.email.toLowerCase()}, ${input.role}, ${tokenHash}, ${now}, ${expiresAt}
      WHERE EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})
        AND ${seatsOpen(groupId)}`.execute(control.db);
    if (result.numAffectedRows !== 1n) {
      if (await seatsFull(control, groupId)) return { kind: "seat_limit" };
      throw new AppError("conflict", {});
    }
    return { kind: "invited", invitationId, token, expiresAt };
  }, signal);
}

export function joinGroup(
  control: ControlDb,
  actor: string,
  recipient: r<{ email: string; emailVerified: boolean }>,
  input: r<JoinGroup>,
  clock: Clock,
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  const tokenHash = hashInviteToken(input.token);
  return commitGroupJoin(
    control,
    actor,
    async (now) => {
      // A Space invite link is found by its token's hash and needs no address; any other token is the
      // code of an email invitation, which only its verified recipient may use.
      const link = await readLinkCredential(control, actor, tokenHash, now);
      if (link !== undefined) return link;
      if (!recipient.emailVerified) return { kind: "invalid_invitation" };
      return readInvitationCredential(
        control,
        actor,
        recipient,
        tokenHash,
        now,
      );
    },
    clock,
    requiredSchemaVersion,
    provisioning,
    signal,
  );
}

async function readInvitationCredential(
  control: ControlDb,
  actor: string,
  recipient: r<{ email: string }>,
  tokenHash: string,
  now: number,
): Promise<JoinCredential | JoinGroupResult> {
  const invitation = await control.db
    .selectFrom("group_invitations as invitation")
    .innerJoin("groups", "groups.id", "invitation.group_id")
    .innerJoin("entitlements", "entitlements.group_id", "groups.id")
    .select([
      "invitation.id",
      "invitation.group_id",
      "invitation.role",
      "groups.access_epoch",
    ])
    .where("invitation.token_hash", "=", tokenHash)
    .where("invitation.email", "=", recipient.email.toLowerCase())
    .where("invitation.expires_at", ">", now)
    .where("invitation.revoked_at", "is", null)
    .where("invitation.consumed_at", "is", null)
    .where("entitlements.active", "=", 1)
    .where("groups.status", "in", ["provisioning", "active"])
    .executeTakeFirst();
  if (invitation === undefined) return { kind: "invalid_invitation" };
  const { id, group_id: groupId, access_epoch: epoch } = invitation;
  const admitted = sql<boolean>`EXISTS (SELECT 1 FROM group_invitations AS invitation
    JOIN groups ON groups.id = invitation.group_id JOIN entitlements ON entitlements.group_id = groups.id
    WHERE invitation.id = ${id} AND invitation.consumed_at IS NULL
      AND invitation.revoked_at IS NULL AND invitation.expires_at > ${now}
      AND groups.access_epoch = ${epoch} AND groups.status IN ('provisioning', 'active') AND entitlements.active = 1)`;
  return {
    groupId,
    epoch,
    role: invitation.role,
    admitted,
    spend: (available) =>
      sql`UPDATE group_invitations SET consumed_by = ${actor}, consumed_at = ${now}
        WHERE id = ${id} AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}
          AND ${admitted} AND ${available}`,
    spent: sql<boolean>`EXISTS (SELECT 1 FROM group_invitations
      WHERE id = ${id} AND consumed_by = ${actor} AND consumed_at = ${now} AND revoked_at IS NULL)`,
  };
}

export function revokeInvite(
  control: ControlDb,
  actor: string,
  groupId: string,
  invitationId: string,
  now: number,
  signal: AbortSignal,
): Promise<RevokeInviteResult> {
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId);
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.role === "member"
    )
      return { kind: "not_authorized" };
    const invitation = await control.db
      .selectFrom("group_invitations")
      .select("role")
      .where("id", "=", invitationId)
      .where("group_id", "=", groupId)
      .executeTakeFirst();
    if (invitation?.role === "admin" && scope.role !== "owner")
      return { kind: "not_authorized" };
    const results = await control.batch([
      control.db
        .updateTable("group_invitations")
        .set({ revoked_at: now })
        .where("id", "=", invitationId)
        .where("group_id", "=", groupId)
        .where("revoked_at", "is", null)
        .where("consumed_at", "is", null)
        .where(
          sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})`,
        ),
      control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", groupId),
    ]);
    if (Number(results[1]?.rows[0]?.access_epoch) !== scope.access_epoch)
      throw new AppError("conflict", {});
    return { kind: results[0]!.rowsAffected > 0 ? "revoked" : "existing" };
  }, signal);
}
