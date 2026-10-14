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
import { CHANGED, changeStatements, groupRecipients } from "./changes";
import { readGroupScope } from "./group-members";
import {
  provisioningAvailable,
  reserveGroupTenant,
  tenantReady,
  type GroupProvisioning,
  type ProvisioningEnqueue,
} from "./group-provisioning";
import { prepareEnqueue, readEnqueueResult } from "./jobs-enqueue";

type JoinInvitation = {
  id: string;
  group_id: string;
  role: "admin" | "member";
  access_epoch: number;
};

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
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  if (!recipient.emailVerified)
    return Promise.resolve({ kind: "invalid_invitation" });
  const tokenHash = createHash("sha256").update(input.token).digest("hex");
  const prepared = provisioning.prepare(actor);
  return commitGroupJoin(
    control,
    actor,
    recipient,
    tokenHash,
    clock,
    requiredSchemaVersion,
    provisioning,
    prepared,
    signal,
  );
}

async function commitGroupJoin(
  control: ControlDb,
  actor: string,
  recipient: r<{ email: string; emailVerified: boolean }>,
  tokenHash: string,
  clock: Clock,
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  prepared: r<ProvisioningEnqueue>,
  signal: AbortSignal,
): Promise<JoinGroupResult> {
  const result = await control.withWriteRetry(async () => {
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
    if (invitation === undefined)
      return { outcome: { kind: "invalid_invitation" as const } };
    const { group_id: groupId, access_epoch: epoch } = invitation;
    const statements = groupJoinStatements(
      actor,
      invitation,
      prepared,
      requiredSchemaVersion,
      now,
    );
    const results = await control.batch([
      ...prepareEnqueue(
        control,
        prepared,
        sql<boolean>`(${statements.admitted}) AND NOT ${tenantReady(actor, requiredSchemaVersion)}`,
      ),
      ...statements.effects.map((statement) => statement.compile(control.db)),
    ]);
    // Two enqueue statements, then the effects: consume, insert, epoch, two feed statements, state.
    const changed = results[3]!.rowsAffected > 0;
    const state = results[7]!.rows[0];
    const accessEpoch = Number(state?.access_epoch);
    if (accessEpoch !== epoch + (changed ? 1 : 0))
      throw new AppError("conflict", {});
    const enqueue = readEnqueueResult(prepared, results);
    if (results[2]!.rowsAffected === 0) {
      if (state?.admitted === 1 && state.available !== 1)
        return { outcome: { kind: "capacity_exhausted" as const }, enqueue };
      return { outcome: { kind: "invalid_invitation" as const } };
    }
    return {
      outcome: {
        kind: changed ? ("joined" as const) : ("existing" as const),
        groupId,
        accessEpoch,
      },
      ...(enqueue.kind === "capacity_exhausted" ? {} : { enqueue }),
    };
  }, signal);
  if (result.enqueue !== undefined)
    provisioning.notify(prepared, result.enqueue);
  return result.outcome;
}

function groupJoinStatements(
  actor: string,
  invitation: r<JoinInvitation>,
  prepared: r<ProvisioningEnqueue>,
  requiredSchemaVersion: number,
  now: number,
) {
  const { group_id: groupId, access_epoch: epoch } = invitation;
  const available = provisioningAvailable(
    actor,
    prepared,
    requiredSchemaVersion,
  );
  const admitted = sql<boolean>`EXISTS (SELECT 1 FROM group_invitations AS invitation
    JOIN groups ON groups.id = invitation.group_id JOIN entitlements ON entitlements.group_id = groups.id
    WHERE invitation.id = ${invitation.id} AND invitation.consumed_at IS NULL
      AND invitation.revoked_at IS NULL AND invitation.expires_at > ${now}
      AND groups.access_epoch = ${epoch} AND groups.status IN ('provisioning', 'active') AND entitlements.active = 1)`;
  return {
    admitted,
    effects: [
      sql`UPDATE group_invitations SET consumed_by = ${actor}, consumed_at = ${now}
        WHERE id = ${invitation.id} AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ${now}
          AND ${admitted} AND ${available}`,
      sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
        SELECT ${groupId}, ${actor}, ${invitation.role}, ${now} WHERE changes() > 0
          AND EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${epoch})
        ON CONFLICT (group_id, tenant_id) DO NOTHING`,
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId}
        AND access_epoch = ${epoch} AND changes() > 0 RETURNING access_epoch`,
      // Every member, the new one included, learns the membership changed (C120).
      ...changeStatements({
        kind: "group_members",
        recipients: groupRecipients(groupId),
        when: CHANGED,
        now,
      }),
      sql`SELECT access_epoch, ${available} AS available, ${admitted} AS admitted FROM groups WHERE id = ${groupId}`,
      reserveGroupTenant(
        actor,
        groupId,
        prepared,
        sql<boolean>`EXISTS (SELECT 1 FROM group_invitations
        WHERE id = ${invitation.id} AND consumed_by = ${actor} AND consumed_at = ${now} AND revoked_at IS NULL)`,
      ),
    ],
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
