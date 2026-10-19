import type { ControlDb } from "@server/common/control-db/client";
import { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { disposeDeletedGroups } from "@server/common/control-db/queries/group-deletion";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  entriesOf,
  headsOf,
  makeFeedFixture,
} from "../../../support/change-feed";
import { seedGroupCache } from "../../../support/groups-fixture";

// Group deletion (P3-14): one batch ends a 50-member group for everyone and tells each member's feed;
// disposal then removes its server state in batches of at most LIMIT rows per table.
const MEMBERS = 50;
const SELECT_ALL = 10;
const INVITATIONS = 5;
const CACHE_ROWS = 25;
const EXTRA_DEPENDENCIES = 20;
const LIMIT = 20;
const logger = createLogger({ service: "test", strict: true });

type GroupQueries = Awaited<ReturnType<typeof makeFeedFixture>>["groups"];
const SIGNAL = new AbortController().signal;
/** The fixture's users in order (owner, members, outsider last) and the owner's first chat. */
type People = r<{
  userIds: string[];
  chatKey: string;
  outsider: { userId: string; email: string };
}>;
type Rows = {
  members: number;
  chats: number;
  selectAll: number;
  invitations: number;
  cache: number;
  dependencies: number;
};

function chatKeyOf(index: number) {
  return index.toString(16).padStart(64, "f");
}

/** Each member assigns a chat, ten select all, the owner shares 25 cached targets with 45 dependencies. */
async function seedGroupState(
  control: ControlDb,
  groups: r<GroupQueries>,
  people: People,
  groupId: string,
) {
  const { userIds, chatKey } = people;
  const members = userIds.slice(1, MEMBERS + 1);
  await control.batch([
    control.db.insertInto("group_assignments").values([
      ...members.map((member, index) => ({
        id: `chat-assignment-${index}`,
        group_id: groupId,
        owner_tenant_id: member,
        mode: "chat" as const,
        chat_key: chatKeyOf(index),
        created_at: 1000,
      })),
      ...members.slice(0, SELECT_ALL).map((member, index) => ({
        id: `select-all-assignment-${index}`,
        group_id: groupId,
        owner_tenant_id: member,
        mode: "select_all" as const,
        chat_key: null,
        created_at: 1000,
      })),
    ]),
  ]);
  const { access_epoch: accessEpoch } = await control.db
    .selectFrom("groups")
    .select("access_epoch")
    .where("id", "=", groupId)
    .executeTakeFirstOrThrow();
  for (let index = 0; index < CACHE_ROWS; index++)
    await seedGroupCache(control, {
      id: `cache-${index}`,
      groupId,
      ownerTenantId: userIds[0]!,
      chatKey,
      accessEpoch,
    });
  await control.run(
    control.db.insertInto("suggestion_dependencies").values(
      Array.from({ length: EXTRA_DEPENDENCIES }, (_, index) => ({
        suggestion_id: `cache-${index}`,
        owner_tenant_id: userIds[0]!,
        chat_key: chatKey,
        memory_id: `extra-memory-${index}`,
      })),
    ),
  );
  const invited = await groups.invite(
    userIds[0]!,
    groupId,
    {
      emails: Array.from(
        { length: INVITATIONS },
        (_, index) => `pending-${index}@example.test`,
      ),
      role: "member",
    },
    SIGNAL,
  );
  if (invited.kind !== "invited") throw new Error(invited.kind);
  return invited.invitations.map((invitation) => invitation.invitationId);
}

async function rowsOf(control: ControlDb, groupId: string): Promise<Rows> {
  const result = await sql<Rows>`SELECT
      (SELECT count(*) FROM group_members WHERE group_id = ${groupId}) AS members,
      (SELECT count(*) FROM group_assignments WHERE group_id = ${groupId} AND mode = 'chat') AS chats,
      (SELECT count(*) FROM group_assignments WHERE group_id = ${groupId} AND mode = 'select_all') AS "selectAll",
      (SELECT count(*) FROM group_invitations WHERE group_id = ${groupId}) AS invitations,
      (SELECT count(*) FROM suggestion_cache WHERE group_id = ${groupId}) AS cache,
      (SELECT count(*) FROM suggestion_dependencies AS dependency
        JOIN suggestion_cache AS cache ON cache.id = dependency.suggestion_id
        WHERE cache.group_id = ${groupId}) AS dependencies`.execute(control.db);
  return result.rows[0]!;
}

/** What members can still do with the deleted group: nothing. */
async function expectGone(
  control: ControlDb,
  groups: r<GroupQueries>,
  people: People,
  groupId: string,
  invitationId: string,
) {
  const signal = SIGNAL;
  const [owner, member] = people.userIds;
  for (const user of [owner!, member!]) {
    const listed = await groups.list(user, { limit: 100 });
    expect(listed.items.map((item) => item.groupId)).not.toContain(groupId);
    expect(await groups.listMembers(user, groupId, { limit: 10 })).toEqual({
      kind: "not_authorized",
    });
  }
  expect((await groups.leave(member!, groupId, signal)).kind).toBe(
    "not_authorized",
  );
  expect(
    (
      await groups.invite(
        owner!,
        groupId,
        { emails: ["late@example.test"], role: "member" },
        signal,
      )
    ).kind,
  ).toBe("not_authorized");
  const { outsider } = people;
  expect(
    (
      await groups.acceptInvitation(
        outsider.userId,
        { email: outsider.email, emailVerified: true },
        invitationId,
        signal,
      )
    ).kind,
  ).toBe("invalid_invitation");
  const eligibility = createEligibilityQueries(control, {
    requiredSchemaVersion: 1,
  });
  expect(await eligibility.accessEpoch(groupId, member!)).toBeNull();
}

/** Disposes until the group is finished, checking every batch's bound; returns the batch count. */
async function disposeAll(control: ControlDb, groupId: string) {
  let batches = 0;
  for (;;) {
    const before = await rowsOf(control, groupId);
    const started = performance.now();
    const batch = await disposeDeletedGroups(
      control,
      { now: 5000, limit: LIMIT },
      new AbortController().signal,
    );
    if (batch === null) return batches;
    batches++;
    const durationMs = Math.round(performance.now() - started);
    logger.info("group.disposal_latency", { count: batch.removed, durationMs });
    const after = await rowsOf(control, groupId);
    for (const key of Object.keys(before) as (keyof Rows)[])
      expect(before[key] - after[key]).toBeLessThanOrEqual(LIMIT);
    expect(batch.groupId).toBe(groupId);
    expect(batch.disposed).toBe(Object.values(after).every((n) => n === 0));
    const { name } = await control.db
      .selectFrom("groups")
      .select("name")
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    expect(name).toBe(batch.disposed ? "(deleted)" : "Synthetic paid group");
  }
}

test("the owner deletes a 50-member group for every member in one batch, and disposal removes its state in bounded batches", async () => {
  const fixture = await makeFeedFixture(MEMBERS + 2, MEMBERS, 3);
  try {
    const { control, group, groups, signal, userIds } = fixture;
    const { groupId } = group;
    const [owner, member] = userIds;
    const formerMembers = userIds.slice(0, MEMBERS + 1);
    // The outsider's own group keeps its rows throughout.
    const other = await fixture.createGroup(MEMBERS + 1);
    await seedGroupCache(control, {
      id: "other-cache",
      groupId: other.groupId,
      ownerTenantId: userIds.at(-1)!,
      chatKey: fixture.chatKeys[0]!,
      accessEpoch: other.accessEpoch,
    });
    const people: People = {
      userIds,
      chatKey: fixture.chatKeys[0]!,
      outsider: fixture.users.at(-1)!,
    };
    const invitationIds = await seedGroupState(
      control,
      groups,
      people,
      groupId,
    );
    const otherRows = await rowsOf(control, other.groupId);
    expect(await rowsOf(control, groupId)).toEqual({
      members: MEMBERS + 1,
      chats: MEMBERS,
      selectAll: SELECT_ALL,
      // Each member joined through an invitation the join consumed.
      invitations: MEMBERS + INVITATIONS,
      cache: CACHE_ROWS,
      dependencies: CACHE_ROWS + EXTRA_DEPENDENCIES,
    });
    const epoch = await control.db
      .selectFrom("groups")
      .select("access_epoch")
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    const before = await headsOf(control, userIds);
    expect(await groups.delete(member!, groupId, signal)).toEqual({
      kind: "not_authorized",
    });
    expect(await headsOf(control, userIds)).toEqual(before);
    const started = performance.now();
    expect(await groups.delete(owner!, groupId, signal)).toEqual({
      kind: "deleted",
    });
    logger.info("group.delete_latency", {
      count: formerMembers.length,
      durationMs: Math.round(performance.now() - started),
    });
    // Every former member's feed gained both entries in the deleting batch; the outsider's did not.
    const after = await headsOf(control, userIds);
    expect(after.map((head, index) => head - before[index]!)).toEqual(
      userIds.map((_, index) => (index <= MEMBERS ? 2 : 0)),
    );
    for (const user of formerMembers)
      expect(
        await entriesOf(control, user, before[userIds.indexOf(user)]!),
      ).toEqual([
        { kind: "group_members", groupId },
        { kind: "group_chats", groupId },
      ]);
    const deleted = await control.db
      .selectFrom("groups")
      .innerJoin("entitlements", "entitlements.group_id", "groups.id")
      .select(["access_epoch", "deleted_at", "disposed_at", "active"])
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    expect(deleted).toEqual({
      access_epoch: epoch.access_epoch + 1,
      deleted_at: 1000,
      disposed_at: null,
      active: 0,
    });
    await expectGone(control, groups, people, groupId, invitationIds[0]!);
    // A repeat by the owner answers `existing` and writes nothing.
    const settled = await headsOf(control, userIds);
    expect(await groups.delete(owner!, groupId, signal)).toEqual({
      kind: "existing",
    });
    expect(await groups.delete(member!, groupId, signal)).toEqual({
      kind: "not_authorized",
    });
    expect(await headsOf(control, userIds)).toEqual(settled);
    // 51 memberships and 55 invitations at 20 a batch take three batches; the third finishes the group.
    expect(await disposeAll(control, groupId)).toBe(3);
    expect(await rowsOf(control, groupId)).toEqual({
      members: 0,
      chats: 0,
      selectAll: 0,
      invitations: 0,
      cache: 0,
      dependencies: 0,
    });
    expect(await rowsOf(control, other.groupId)).toEqual(otherRows);
    // Only content-free receipts stay: the group row with its ids and times but not its typed name,
    // its consumed grant, its inactive entitlement, and its creation receipt without the name.
    expect(
      await control.db
        .selectFrom("groups")
        .innerJoin(
          "pilot_grants",
          "pilot_grants.consumed_group_id",
          "groups.id",
        )
        .innerJoin(
          "group_creation_operations as operation",
          "operation.group_id",
          "groups.id",
        )
        .select([
          "groups.name",
          "groups.owner_tenant_id",
          "groups.created_at",
          "deleted_at",
          "disposed_at",
          "operation.operation_id",
          "operation.name as receipt_name",
        ])
        .where("groups.id", "=", groupId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      name: "(deleted)",
      owner_tenant_id: owner!,
      created_at: 1000,
      deleted_at: 1000,
      disposed_at: 5000,
      operation_id: "create-group",
      receipt_name: "(deleted)",
    });
    // The other group keeps its name.
    expect(
      await control.db
        .selectFrom("group_creation_operations")
        .select("name")
        .where("group_id", "=", other.groupId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ name: "Synthetic paid group" });
    expect(await groups.delete(owner!, groupId, signal)).toEqual({
      kind: "existing",
    });
    await expectGone(control, groups, people, groupId, invitationIds[1]!);
  } finally {
    await fixture.cleanup();
  }
}, 60_000);
