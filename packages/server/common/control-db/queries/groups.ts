import type {
  CreateGroup,
  CreateGroupResult,
  GroupsPage,
  InviteMember,
  JoinGroup,
  ListGroupsResult,
  SetMemberRole,
} from "@common/contracts/http/groups";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { inviteMember, joinGroup, revokeInvite } from "./group-invites";
import {
  leaveGroup,
  removeGroupMember,
  setGroupMemberRole,
} from "./group-members";

type GroupPolicy = { invitationTtlMs: number };
type InvitationRecipient = { email: string; emailVerified: boolean };

export function createGroupQueries(
  control: ControlDb,
  clock: Clock,
  policy: r<GroupPolicy>,
) {
  return {
    list: (actor: string, input: r<GroupsPage>) =>
      listGroups(control, actor, input),
    create: (actor: string, input: r<CreateGroup>, signal: AbortSignal) =>
      createGroup(control, actor, input, clock.now(), signal),
    invite: (
      actor: string,
      groupId: string,
      input: r<InviteMember>,
      signal: AbortSignal,
    ) =>
      inviteMember(
        control,
        actor,
        groupId,
        input,
        clock.now(),
        policy.invitationTtlMs,
        signal,
      ),
    join: (
      actor: string,
      recipient: r<InvitationRecipient>,
      input: r<JoinGroup>,
      signal: AbortSignal,
    ) => joinGroup(control, actor, recipient, input, clock, signal),
    revokeInvite: (
      actor: string,
      groupId: string,
      invitationId: string,
      signal: AbortSignal,
    ) =>
      revokeInvite(control, actor, groupId, invitationId, clock.now(), signal),
    leave: (actor: string, groupId: string, signal: AbortSignal) =>
      leaveGroup(control, actor, groupId, signal),
    removeMember: (
      actor: string,
      groupId: string,
      memberTenantId: string,
      signal: AbortSignal,
    ) => removeGroupMember(control, actor, groupId, memberTenantId, signal),
    setRole: (
      actor: string,
      groupId: string,
      input: r<SetMemberRole>,
      signal: AbortSignal,
    ) => setGroupMemberRole(control, actor, groupId, input, signal),
  };
}

async function listGroups(
  control: ControlDb,
  actor: string,
  input: r<GroupsPage>,
): Promise<ListGroupsResult> {
  let query = control.db
    .selectFrom("groups")
    .innerJoin("group_members", "group_members.group_id", "groups.id")
    .select([
      "groups.id as groupId",
      "groups.name",
      "groups.status",
      "group_members.role",
      "groups.access_epoch as accessEpoch",
    ])
    .where("group_members.tenant_id", "=", actor)
    .orderBy("groups.id")
    .limit(input.limit + 1);
  if (input.after !== undefined)
    query = query.where("groups.id", ">", input.after);
  const rows = await query.execute();
  const items = rows.slice(0, input.limit);
  return {
    kind: "listed",
    items,
    next: rows.length > input.limit ? items.at(-1)!.groupId : null,
  };
}

async function createGroup(
  control: ControlDb,
  actor: string,
  input: r<CreateGroup>,
  now: number,
  signal: AbortSignal,
): Promise<CreateGroupResult> {
  const groupId = uuidv7();
  return control.withWriteRetry(async () => {
    const statements = [
      sql`INSERT INTO groups (id, status, name, owner_tenant_id, access_epoch, created_at)
        SELECT ${groupId}, 'provisioning', ${input.name}, ${actor}, 0, ${now}
        WHERE EXISTS (SELECT 1 FROM pilot_grants WHERE tenant_id = ${actor} AND consumed_group_id IS NULL)
          AND NOT EXISTS (SELECT 1 FROM group_creation_operations WHERE actor_tenant_id = ${actor} AND operation_id = ${input.operationId})
        ON CONFLICT (id) DO NOTHING`,
      sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at)
        SELECT ${groupId}, id, 1, ${now} FROM pilot_grants
        WHERE tenant_id = ${actor} AND consumed_group_id IS NULL
          AND EXISTS (SELECT 1 FROM groups WHERE id = ${groupId})
        ORDER BY issued_at, id LIMIT 1 ON CONFLICT (group_id) DO NOTHING`,
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId} AND changes() > 0`,
      sql`UPDATE pilot_grants SET consumed_group_id = ${groupId}
        WHERE id = (SELECT grant_id FROM entitlements WHERE group_id = ${groupId}) AND consumed_group_id IS NULL`,
      sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
        SELECT ${groupId}, ${actor}, 'owner', ${now} WHERE EXISTS (SELECT 1 FROM entitlements WHERE group_id = ${groupId})
        ON CONFLICT (group_id, tenant_id) DO NOTHING`,
      sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = ${groupId} AND changes() > 0`,
      sql`INSERT INTO group_creation_operations (actor_tenant_id, operation_id, name, group_id)
        SELECT ${actor}, ${input.operationId}, ${input.name}, ${groupId} WHERE EXISTS (SELECT 1 FROM groups WHERE id = ${groupId})
        ON CONFLICT (actor_tenant_id, operation_id) DO NOTHING`,
      sql`SELECT access_epoch FROM groups WHERE id = (SELECT group_id FROM group_creation_operations
        WHERE actor_tenant_id = ${actor} AND operation_id = ${input.operationId})`,
    ];
    const results = await control.batch(
      statements.map((statement) => statement.compile(control.db)),
    );
    const operation = await control.db
      .selectFrom("group_creation_operations as operation")
      .innerJoin("groups", "groups.id", "operation.group_id")
      .select([
        "operation.name",
        "groups.id",
        "groups.status",
        "groups.access_epoch",
      ])
      .where("operation.actor_tenant_id", "=", actor)
      .where("operation.operation_id", "=", input.operationId)
      .executeTakeFirst();
    if (operation === undefined) return { kind: "entitlement_required" };
    if (operation.name !== input.name) return { kind: "operation_conflict" };
    return {
      kind: results[0]!.rowsAffected > 0 ? "created" : "existing",
      groupId: operation.id,
      status: operation.status,
      accessEpoch: Number(
        results[7]?.rows[0]?.access_epoch ?? operation.access_epoch,
      ),
    };
  }, signal);
}
