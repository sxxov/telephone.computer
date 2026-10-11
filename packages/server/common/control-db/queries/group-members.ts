import type {
  MembershipChangeResult,
  SetMemberRole,
} from "@common/contracts/http/groups";
import { AppError } from "@server/common/platform/errors";
import { sql, type Compilable } from "kysely";
import type { ControlDb } from "../client";

export function readGroupScope(
  control: ControlDb,
  actor: string,
  groupId: string,
  target: string = actor,
) {
  return control.db
    .selectFrom("groups")
    .innerJoin("group_members as actor", (join) =>
      join
        .onRef("actor.group_id", "=", "groups.id")
        .on("actor.tenant_id", "=", actor),
    )
    .leftJoin("group_members as target", (join) =>
      join
        .onRef("target.group_id", "=", "groups.id")
        .on("target.tenant_id", "=", target),
    )
    .leftJoin("entitlements", "entitlements.group_id", "groups.id")
    .select([
      "groups.access_epoch",
      "groups.status",
      "actor.role",
      "target.role as target_role",
      "entitlements.active",
    ])
    .where("groups.id", "=", groupId)
    .executeTakeFirst();
}

async function commitMembership(
  control: ControlDb,
  groupId: string,
  epoch: number,
  mutation: r<Compilable>,
) {
  const results = await control.batch([
    mutation,
    sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId}
      AND access_epoch = ${epoch} AND changes() > 0 RETURNING access_epoch`.compile(
      control.db,
    ),
    control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", groupId),
  ]);
  const changed = results[0]!.rowsAffected > 0;
  const accessEpoch = Number(results[2]?.rows[0]?.access_epoch);
  if (accessEpoch !== epoch + (changed ? 1 : 0))
    throw new AppError("conflict", {});
  return {
    kind: changed ? "changed" : "existing",
    accessEpoch,
  } satisfies MembershipChangeResult;
}

export function leaveGroup(
  control: ControlDb,
  actor: string,
  groupId: string,
  signal: AbortSignal,
): Promise<MembershipChangeResult> {
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId);
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.role === "owner"
    )
      return { kind: "not_authorized" };
    const mutation = control.db
      .deleteFrom("group_members")
      .where("group_id", "=", groupId)
      .where("tenant_id", "=", actor)
      .where(
        sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})`,
      );
    return commitMembership(control, groupId, scope.access_epoch, mutation);
  }, signal);
}

export function removeGroupMember(
  control: ControlDb,
  actor: string,
  groupId: string,
  target: string,
  signal: AbortSignal,
): Promise<MembershipChangeResult> {
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(control, actor, groupId, target);
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.role === "member" ||
      scope.target_role === "owner" ||
      (scope.role === "admin" && scope.target_role === "admin")
    )
      return { kind: "not_authorized" };
    const mutation = control.db
      .deleteFrom("group_members")
      .where("group_id", "=", groupId)
      .where("tenant_id", "=", target)
      .where(
        sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})`,
      );
    return commitMembership(control, groupId, scope.access_epoch, mutation);
  }, signal);
}

export function setGroupMemberRole(
  control: ControlDb,
  actor: string,
  groupId: string,
  input: r<SetMemberRole>,
  signal: AbortSignal,
): Promise<MembershipChangeResult> {
  return control.withWriteRetry(async () => {
    const scope = await readGroupScope(
      control,
      actor,
      groupId,
      input.memberTenantId,
    );
    if (
      scope === undefined ||
      scope.status === "expired" ||
      scope.role !== "owner" ||
      scope.target_role === null ||
      scope.target_role === "owner"
    )
      return { kind: "not_authorized" };
    const mutation = control.db
      .updateTable("group_members")
      .set({ role: input.role })
      .where("group_id", "=", groupId)
      .where("tenant_id", "=", input.memberTenantId)
      .where("role", "!=", input.role)
      .where(
        sql<boolean>`EXISTS (SELECT 1 FROM groups WHERE id = ${groupId} AND access_epoch = ${scope.access_epoch})`,
      );
    return commitMembership(control, groupId, scope.access_epoch, mutation);
  }, signal);
}
