import type { SetGroupIcon } from "@common/contracts/http/group-icons";
import type {
  CreateGroup,
  CreateGroupResult,
  GroupsPage,
  InviteMember,
  JoinGroup,
  ListGroupsResult,
  MembersPage,
} from "@common/contracts/http/groups";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements, groupRecipients } from "./changes";
import { deleteGroup } from "./group-deletion";
import { setGroupIcon } from "./group-icons";
import { inviteMember, joinGroup, revokeInvite } from "./group-invites";
import { initialSelection } from "./group-initial-selection";
import { createInviteLinkQueries } from "./group-links";
import { createMembershipQueries, listGroupMembers } from "./group-members";
import {
  activateReadyGroup,
  provisioningAvailable,
  reserveGroupTenant,
  tenantReady,
  type GroupProvisioning,
  type ProvisioningEnqueue,
} from "./group-provisioning";
import { OVER_SEATS } from "./group-seats";
import { prepareEnqueue, readEnqueueResult } from "./jobs-enqueue";
import { creditGift } from "./space-usage";

export type { GroupProvisioning } from "./group-provisioning";
type GroupPolicy = {
  invitationTtlMs: number;
  inviteLinkTtlMs: number;
  inviteLinkMaxUses: number;
  requiredSchemaVersion: number;
};
type InvitationRecipient = { email: string; emailVerified: boolean };

export function createGroupQueries(
  control: ControlDb,
  clock: Clock,
  policy: r<GroupPolicy>,
  provisioning: r<GroupProvisioning>,
) {
  return {
    list: (actor: string, input: r<GroupsPage>) =>
      listGroups(control, actor, input),
    create: (actor: string, input: r<CreateGroup>, signal: AbortSignal) =>
      createGroup(
        control,
        actor,
        input,
        clock.now(),
        policy.requiredSchemaVersion,
        provisioning,
        signal,
      ),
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
    ) =>
      joinGroup(
        control,
        actor,
        recipient,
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
    ...createInviteLinkQueries(control, clock, {
      ttlMs: policy.inviteLinkTtlMs,
      maxUses: policy.inviteLinkMaxUses,
    }),
    setIcon: (
      actor: string,
      groupId: string,
      input: r<SetGroupIcon>,
      signal: AbortSignal,
    ) => setGroupIcon(control, actor, groupId, input, clock.now(), signal),
    listMembers: (actor: string, groupId: string, page: r<MembersPage>) =>
      listGroupMembers(control, actor, groupId, page, policy),
    /** A group's status and epoch as its member reads them now, or null: the one read after a wait for provisioning. */
    readStatus: (actor: string, groupId: string) =>
      readGroupStatus(control, actor, groupId),
    delete: (actor: string, groupId: string, signal: AbortSignal) =>
      deleteGroup(control, actor, groupId, clock.now(), signal),
    ...createMembershipQueries(control, clock),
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
    .leftJoin("entitlements", "entitlements.group_id", "groups.id")
    .select([
      "groups.id as groupId",
      "groups.name",
      "groups.status",
      "group_members.role",
      "groups.access_epoch as accessEpoch",
      "groups.icon_glyph",
      "groups.icon_color",
      OVER_SEATS.as("over_seats"),
    ])
    .where("group_members.tenant_id", "=", actor)
    .where("groups.deleted_at", "is", null)
    .orderBy("groups.id")
    .limit(input.limit + 1);
  if (input.after !== undefined)
    query = query.where("groups.id", ">", input.after);
  const rows = await query.execute();
  const items = rows.slice(0, input.limit).map((row) => ({
    groupId: row.groupId,
    name: row.name,
    status: row.status,
    role: row.role,
    accessEpoch: row.accessEpoch,
    icon:
      row.icon_glyph === null || row.icon_color === null
        ? null
        : { glyph: row.icon_glyph, color: row.icon_color },
    overSeats: Number(row.over_seats),
  }));
  return {
    kind: "listed",
    items,
    next: rows.length > input.limit ? items.at(-1)!.groupId : null,
  };
}

async function readGroupStatus(
  control: ControlDb,
  actor: string,
  groupId: string,
) {
  const row = await control.db
    .selectFrom("groups")
    .innerJoin("group_members", "group_members.group_id", "groups.id")
    .select(["groups.status", "groups.access_epoch as accessEpoch"])
    .where("groups.id", "=", groupId)
    .where("group_members.tenant_id", "=", actor)
    .where("groups.deleted_at", "is", null)
    .executeTakeFirst();
  return row ?? null;
}

async function createGroup(
  control: ControlDb,
  actor: string,
  input: r<CreateGroup>,
  now: number,
  requiredSchemaVersion: number,
  provisioning: r<GroupProvisioning>,
  signal: AbortSignal,
): Promise<CreateGroupResult> {
  const groupId = uuidv7();
  const prepared = provisioning.prepare(actor);
  const result = await control.withWriteRetry(async () => {
    const statements = createGroupStatements(
      actor,
      input,
      groupId,
      now,
      requiredSchemaVersion,
      prepared,
    );
    const results = await control.batch([
      ...prepareEnqueue(control, prepared, statements.eligible),
      ...statements.effects.map((statement) => statement.compile(control.db)),
    ]);
    const operation = results.at(-2)!.rows[0];
    if (operation === undefined) {
      const flags = results.at(-1)!.rows[0];
      if (flags?.grant_available !== 1)
        return { outcome: { kind: "entitlement_required" as const } };
      // Nothing was written: a chat the picked list names is not registered.
      if (flags.selection_known !== 1)
        return { outcome: { kind: "unknown_chat" as const } };
      return {
        outcome: { kind: "capacity_exhausted" as const },
        enqueue: readEnqueueResult(prepared, results),
      };
    }
    if (operation.name !== input.name)
      return { outcome: { kind: "operation_conflict" as const } };
    const enqueue = readEnqueueResult(prepared, results);
    if (operation.available !== 1 && operation.requires_ready === 1)
      return { outcome: { kind: "capacity_exhausted" as const }, enqueue };
    // The batch's final SELECT returns the group's declared columns and availability flag.
    return {
      outcome: {
        kind:
          results[2]!.rowsAffected > 0
            ? ("created" as const)
            : ("existing" as const),
        groupId: operation.id as string,
        status: operation.status as
          "provisioning" | "active" | "paused" | "expired",
        accessEpoch: Number(operation.access_epoch),
      },
      ...(enqueue.kind === "capacity_exhausted" ? {} : { enqueue }),
    };
  }, signal);
  if (result.enqueue !== undefined)
    provisioning.notify(prepared, result.enqueue);
  return result.outcome;
}

/** The actor's creation operation with this name exists: this request, or an earlier one it repeats. */
function operationAccepted(actor: string, input: r<CreateGroup>) {
  return sql<boolean>`EXISTS (SELECT 1 FROM group_creation_operations
    WHERE actor_tenant_id = ${actor} AND operation_id = ${input.operationId} AND name = ${input.name})`;
}

function createGroupStatements(
  actor: string,
  input: r<CreateGroup>,
  groupId: string,
  now: number,
  requiredSchemaVersion: number,
  prepared: r<ProvisioningEnqueue>,
) {
  const operationGroup = sql<string>`(SELECT group_id FROM group_creation_operations
    WHERE actor_tenant_id = ${actor} AND operation_id = ${input.operationId})`;
  const available = provisioningAvailable(
    actor,
    prepared,
    requiredSchemaVersion,
  );
  const accepted = operationAccepted(actor, input);
  const selection = initialSelection(actor, groupId, input.selection, now);
  const eligible = sql<boolean>`NOT ${tenantReady(actor, requiredSchemaVersion)} AND (
    (NOT EXISTS (SELECT 1 FROM group_creation_operations WHERE actor_tenant_id = ${actor} AND operation_id = ${input.operationId})
      AND EXISTS (SELECT 1 FROM pilot_grants WHERE tenant_id = ${actor} AND consumed_group_id IS NULL)
      AND ${selection.known})
    OR EXISTS (SELECT 1 FROM group_creation_operations AS operation
      JOIN groups ON groups.id = operation.group_id JOIN entitlements ON entitlements.group_id = groups.id
      JOIN group_members ON group_members.group_id = groups.id AND group_members.tenant_id = ${actor}
      WHERE operation.actor_tenant_id = ${actor} AND operation.operation_id = ${input.operationId}
        AND operation.name = ${input.name} AND groups.status IN ('provisioning', 'active') AND entitlements.active = 1))`;
  return {
    eligible,
    effects: [
      sql`INSERT INTO groups (id, status, name, owner_tenant_id, access_epoch, created_at)
        SELECT ${groupId}, 'provisioning', ${input.name}, ${actor}, 0, ${now}
        WHERE EXISTS (SELECT 1 FROM pilot_grants WHERE tenant_id = ${actor} AND consumed_group_id IS NULL)
          AND NOT EXISTS (SELECT 1 FROM group_creation_operations WHERE actor_tenant_id = ${actor} AND operation_id = ${input.operationId})
          AND ${available} AND ${selection.known}
        ON CONFLICT (id) DO NOTHING`,
      // The Space starts with the terms of the grant that funds it (BP-01, C134).
      sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at, plan, seats, monthly_messages,
          period_start, period_end, source)
        SELECT ${groupId}, id, 1, ${now}, plan, seats, monthly_messages, period_start, period_end, source
        FROM pilot_grants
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
      // The owner's other devices learn of the new group (C120).
      ...changeStatements({
        kind: "group_members",
        recipients: groupRecipients(groupId),
        when: CHANGED,
        now,
      }),
      // The chosen chats commit with the group, so a Space never exists without them (C131).
      ...selection.effects,
      sql`INSERT INTO group_creation_operations (actor_tenant_id, operation_id, name, group_id)
        SELECT ${actor}, ${input.operationId}, ${input.name}, ${groupId} WHERE EXISTS (SELECT 1 FROM groups WHERE id = ${groupId})
        ON CONFLICT (actor_tenant_id, operation_id) DO NOTHING`,
      creditGift(groupId, now),
      reserveGroupTenant(actor, operationGroup, prepared, accepted),
      activateReadyGroup(operationGroup, requiredSchemaVersion, accepted),
      // A group whose owner's tenant was already ready becomes active now (C120).
      ...changeStatements({
        kind: "group_entitlement",
        recipients: groupRecipients(operationGroup),
        when: CHANGED,
        now,
      }),
      sql`SELECT operation.name, groups.id, groups.status, groups.access_epoch, ${available} AS available,
          EXISTS (SELECT 1 FROM entitlements JOIN group_members ON group_members.group_id = entitlements.group_id
            WHERE entitlements.group_id = groups.id AND entitlements.active = 1
              AND group_members.tenant_id = ${actor} AND group_members.role = 'owner'
              AND groups.status IN ('provisioning', 'active')) AS requires_ready
        FROM group_creation_operations AS operation JOIN groups ON groups.id = operation.group_id
        WHERE operation.actor_tenant_id = ${actor} AND operation.operation_id = ${input.operationId}`,
      sql`SELECT EXISTS (SELECT 1 FROM pilot_grants WHERE tenant_id = ${actor} AND consumed_group_id IS NULL) AS grant_available,
        ${selection.known} AS selection_known`,
    ],
  };
}
