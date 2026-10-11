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
import { createHash, randomBytes } from "node:crypto";
import type { ControlDb } from "../client";
import { readGroupScope } from "./group-members";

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
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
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
      WHERE EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})`.execute(
      control.db,
    );
    if (result.numAffectedRows !== 1n) throw new AppError("conflict", {});
    return { kind: "invited", invitationId, token, expiresAt };
  }, signal);
}

export function joinGroup(
  control: ControlDb,
  actor: string,
  recipient: r<{ email: string; emailVerified: boolean }>,
  input: r<JoinGroup>,
  clock: Clock,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  if (!recipient.emailVerified)
    return Promise.resolve({ kind: "invalid_invitation" });
  const tokenHash = createHash("sha256").update(input.token).digest("hex");
  return control.withWriteRetry(async () => {
    const now = clock.now();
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
    const { group_id: groupId, access_epoch: epoch } = invitation;
    const results = await control.batch([
      sql`UPDATE group_invitations SET consumed_by = ${actor}, consumed_at = ${now}
        WHERE id = ${invitation.id} AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}
          AND EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${epoch})`.compile(
        control.db,
      ),
      sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
        SELECT ${groupId}, ${actor}, ${invitation.role}, ${now} WHERE changes() > 0
          AND EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${epoch})
        ON CONFLICT (group_id, tenant_id) DO NOTHING`.compile(control.db),
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId}
        AND access_epoch = ${epoch} AND changes() > 0 RETURNING access_epoch`.compile(
        control.db,
      ),
      control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", groupId),
    ]);
    const changed = results[1]!.rowsAffected > 0;
    const accessEpoch = Number(results[3]?.rows[0]?.access_epoch);
    if (accessEpoch !== epoch + (changed ? 1 : 0))
      throw new AppError("conflict", {});
    if (results[0]!.rowsAffected === 0) return { kind: "invalid_invitation" };
    return { kind: changed ? "joined" : "existing", groupId, accessEpoch };
  }, signal);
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
