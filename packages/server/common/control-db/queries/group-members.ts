import type {
  ListMembersResult,
  MembersPage,
  MembershipChangeResult,
  SetMemberRole,
} from "@common/contracts/http/groups";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { sql, type Compilable } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements, groupRecipients } from "./changes";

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
    .where("groups.deleted_at", "is", null)
    .executeTakeFirst();
}

type MembershipChange = {
  groupId: string;
  epoch: number;
  now: number;
  /** The member the change removed, who learns of it with the remaining members. */
  departed?: string;
};

async function commitMembership(
  control: ControlDb,
  change: r<MembershipChange>,
  mutation: r<Compilable>,
) {
  const { groupId, epoch } = change;
  const results = await control.batch([
    mutation,
    sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId}
      AND access_epoch = ${epoch} AND changes() > 0 RETURNING access_epoch`.compile(
      control.db,
    ),
    // Every member, and the one who left, learns the membership changed (C120).
    ...changeStatements({
      kind: "group_members",
      recipients: groupRecipients(groupId, change.departed),
      when: CHANGED,
      now: change.now,
    }),
    control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", groupId),
  ]);
  const changed = results[0]!.rowsAffected > 0;
  const accessEpoch = Number(results.at(-1)?.rows[0]?.access_epoch);
  if (accessEpoch !== epoch + (changed ? 1 : 0))
    throw new AppError("conflict", {});
  return {
    kind: changed ? "changed" : "existing",
    accessEpoch,
  } satisfies MembershipChangeResult;
}

function leaveGroup(
  control: ControlDb,
  actor: string,
  groupId: string,
  now: number,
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
    return commitMembership(
      control,
      { groupId, epoch: scope.access_epoch, now, departed: actor },
      mutation,
    );
  }, signal);
}

function removeGroupMember(
  control: ControlDb,
  actor: string,
  groupId: string,
  target: string,
  now: number,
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
    return commitMembership(
      control,
      { groupId, epoch: scope.access_epoch, now, departed: target },
      mutation,
    );
  }, signal);
}

function setGroupMemberRole(
  control: ControlDb,
  actor: string,
  groupId: string,
  input: r<SetMemberRole>,
  now: number,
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
    return commitMembership(
      control,
      { groupId, epoch: scope.access_epoch, now },
      mutation,
    );
  }, signal);
}

/** Leaving, removing a member and changing a role, each stamped with the clock's time. */
export function createMembershipQueries(control: ControlDb, clock: Clock) {
  return {
    leave: (actor: string, groupId: string, signal: AbortSignal) =>
      leaveGroup(control, actor, groupId, clock.now(), signal),
    removeMember: (
      actor: string,
      groupId: string,
      memberTenantId: string,
      signal: AbortSignal,
    ) =>
      removeGroupMember(
        control,
        actor,
        groupId,
        memberTenantId,
        clock.now(),
        signal,
      ),
    setRole: (
      actor: string,
      groupId: string,
      input: r<SetMemberRole>,
      signal: AbortSignal,
    ) =>
      setGroupMemberRole(control, actor, groupId, input, clock.now(), signal),
  };
}

function memberRows(
  control: ControlDb,
  actor: string,
  groupId: string,
  page: r<MembersPage>,
  requiredSchemaVersion: number,
) {
  const { cursor } = page;
  return control.db
    .with("scope", (db) =>
      db
        .selectFrom("groups")
        .innerJoin("group_members as actor", (join) =>
          join
            .onRef("actor.group_id", "=", "groups.id")
            .on("actor.tenant_id", "=", actor),
        )
        .select("groups.access_epoch")
        .where("groups.id", "=", groupId)
        .where("groups.status", "!=", "expired")
        .where("groups.deleted_at", "is", null),
    )
    .selectFrom("scope")
    .leftJoin("group_members as member", (join) =>
      cursor === undefined
        ? join.on("member.group_id", "=", groupId)
        : join
            .on("member.group_id", "=", groupId)
            .on("scope.access_epoch", "=", cursor.accessEpoch)
            .on((eb) =>
              eb.or([
                eb("member.joined_at", "<", cursor.joinedAt),
                eb.and([
                  eb("member.joined_at", "=", cursor.joinedAt),
                  eb("member.tenant_id", "<", cursor.memberTenantId),
                ]),
              ]),
            ),
    )
    .leftJoin("user", "user.id", "member.tenant_id")
    .leftJoin("tenants", "tenants.user_id", "member.tenant_id")
    .select([
      "scope.access_epoch",
      "member.tenant_id",
      "member.role",
      "member.joined_at",
      "user.name",
      sql<MemberStatus>`CASE
        WHEN tenants.state = 'ready' AND tenants.schema_version >= ${requiredSchemaVersion} THEN 'ready'
        WHEN tenants.state = 'failed' THEN 'failed'
        ELSE 'provisioning' END`.as("status"),
    ])
    .orderBy("member.joined_at", "desc")
    .orderBy("member.tenant_id", "desc")
    .limit(page.limit + 1)
    .execute();
}

/**
 * One page of a group's members, newest first, for any current member of a
 * group that has not expired. A cursor from another access epoch answers
 * `access_changed`, so a client never mixes pages of two memberships.
 */
export async function listGroupMembers(
  control: ControlDb,
  actor: string,
  groupId: string,
  page: r<MembersPage>,
  policy: r<{ requiredSchemaVersion: number }>,
): Promise<ListMembersResult> {
  const rows = await memberRows(
    control,
    actor,
    groupId,
    page,
    policy.requiredSchemaVersion,
  );
  const scope = rows[0];
  if (scope === undefined) return { kind: "not_authorized" };
  const accessEpoch = scope.access_epoch;
  if (page.cursor !== undefined && page.cursor.accessEpoch !== accessEpoch)
    return { kind: "access_changed" };
  const items = rows.flatMap((row) =>
    row.tenant_id === null || row.role === null || row.joined_at === null
      ? []
      : [
          {
            memberTenantId: row.tenant_id,
            name: row.name,
            role: row.role,
            status: row.status,
            joinedAt: row.joined_at,
          },
        ],
  );
  const more = items.length > page.limit;
  if (more) items.pop();
  const last = items.at(-1);
  return {
    kind: "members",
    accessEpoch,
    items,
    next:
      more && last !== undefined
        ? `${accessEpoch}.${last.joinedAt}.${last.memberTenantId}`
        : null,
  };
}

type MemberStatus = Extract<
  ListMembersResult,
  { kind: "members" }
>["items"][number]["status"];
