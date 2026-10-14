import type { ChangeKind } from "@common/contracts/http/changes";
import type { ControlDb } from "@server/common/control-db/client";
import { createChatQueries } from "@server/common/control-db/queries/chats";
import { createTenantQueries } from "@server/common/control-db/queries/tenants";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  entriesOf,
  headsOf,
  makeFeedFixture,
} from "../../../support/change-feed";
import {
  makeGroupsFixture,
  seedGroupGrant,
} from "../../../support/groups-fixture";

// Every flow that changes what a device must act on writes its change entries in the same batch (C120).

type Expected = { userId: string; wrote: number; kind?: ChangeKind };

/** Runs `change`, then checks how many entries each user's feed gained and the newest one's kind. */
async function expectWrites(
  control: ControlDb,
  groupId: string,
  expected: readonly Expected[],
  change: () => Promise<unknown>,
) {
  const userIds = expected.map((entry) => entry.userId);
  const before = await headsOf(control, userIds);
  await change();
  const after = await headsOf(control, userIds);
  expect(after.map((head, index) => head - before[index]!)).toEqual(
    expected.map((entry) => entry.wrote),
  );
  for (const [index, entry] of expected.entries()) {
    if (entry.wrote === 0) continue;
    const items = await entriesOf(control, entry.userId, before[index]!);
    expect(items.at(-1)).toEqual({ kind: entry.kind!, groupId });
  }
}

function each(userIds: readonly string[], wrote: number, kind?: ChangeKind) {
  return userIds.map((userId) => ({
    userId,
    wrote,
    ...(kind ? { kind } : {}),
  }));
}

test("assignments, Select All and unassignments tell every member of the group and nobody else", async () => {
  const fixture = await makeFeedFixture(4, 2);
  try {
    const { control, group, signal, assignments } = fixture;
    const [owner, , , outsider] = fixture.userIds;
    const members = fixture.userIds.slice(0, 3);
    const chats = (wrote: number) => [
      ...each(members, wrote, "group_chats"),
      { userId: outsider!, wrote: 0 },
    ];
    let epoch = group.accessEpoch;
    await expectWrites(control, group.groupId, chats(1), async () => {
      const result = await assignments.assignChat(
        owner!,
        group.groupId,
        fixture.chatKeys[0]!,
        signal,
      );
      if (result.kind !== "changed") throw new Error(result.kind);
      epoch = result.accessEpoch;
    });
    await expectWrites(control, group.groupId, chats(0), () =>
      assignments.assignChat(
        owner!,
        group.groupId,
        fixture.chatKeys[0]!,
        signal,
      ),
    );
    await expectWrites(control, group.groupId, chats(0), () =>
      assignments.setSelectionMode(
        owner!,
        group.groupId,
        { mode: "all", expectedAccessEpoch: epoch - 1 },
        signal,
      ),
    );
    await expectWrites(control, group.groupId, chats(1), () =>
      assignments.setSelectionMode(
        owner!,
        group.groupId,
        { mode: "all", expectedAccessEpoch: epoch },
        signal,
      ),
    );
    // Deselecting one chat under Select All keeps the others as explicit assignments.
    await expectWrites(control, group.groupId, chats(1), () =>
      assignments.unassignChat(
        owner!,
        group.groupId,
        fixture.chatKeys[1]!,
        signal,
      ),
    );
    await expectWrites(control, group.groupId, chats(1), () =>
      assignments.unassignChat(
        owner!,
        group.groupId,
        fixture.chatKeys[0]!,
        signal,
      ),
    );
    await expectWrites(control, group.groupId, chats(0), () =>
      assignments.assignChat(
        outsider!,
        group.groupId,
        fixture.chatKeys[0]!,
        signal,
      ),
    );
  } finally {
    await fixture.cleanup();
  }
});

/** A live session bound to a registered device of `userId`, as chat registration requires. */
async function seedDevice(control: ControlDb, userId: string) {
  const actor = {
    userId,
    sessionId: `${userId}-session`,
    deviceId: `${userId}-device`,
  };
  await control.batch([
    control.db.insertInto("devices").values({
      id: actor.deviceId,
      user_id: userId,
      installation_id: `${userId}-installation`,
      created_at: 1000,
      revoked_at: null,
    }),
    control.db.insertInto("session").values({
      id: actor.sessionId,
      userId,
      token: `${userId}-token`,
      createdAt: "2026-10-14T00:00:00.000Z",
      updatedAt: "2026-10-14T00:00:00.000Z",
      expiresAt: "2099-01-01T00:00:00.000Z",
      ipAddress: null,
      userAgent: null,
      device_id: actor.deviceId,
    }),
  ]);
  return actor;
}

test("a chat registered under Select All tells the members of each group selecting all its owner's chats", async () => {
  const fixture = await makeFeedFixture(3, 1);
  try {
    const { control, group, signal, assignments } = fixture;
    const [owner, member, outsider] = fixture.userIds;
    const actor = await seedDevice(control, owner!);
    const registry = createChatQueries(control, fixture.clock);
    const chat = (conversationId: string) => ({
      network: "whatsapp" as const,
      accountId: "feed-account",
      conversationId,
    });
    const everyone = (wrote: number) => [
      ...each([owner!, member!], wrote, "group_chats"),
      { userId: outsider!, wrote: 0 },
    ];
    // Explicit selection: a new chat joins no group.
    await expectWrites(control, group.groupId, everyone(0), async () => {
      expect((await registry.register(actor, [chat("one")], signal)).kind).toBe(
        "registered",
      );
    });
    const mode = await assignments.setSelectionMode(
      owner!,
      group.groupId,
      { mode: "all", expectedAccessEpoch: group.accessEpoch + 1 },
      signal,
    );
    expect(mode.kind).toBe("changed");
    await expectWrites(control, group.groupId, everyone(1), () =>
      registry.register(actor, [chat("two"), chat("three")], signal),
    );
    // Registering known chats again changes nothing.
    await expectWrites(control, group.groupId, everyone(0), () =>
      registry.register(actor, [chat("two"), chat("one")], signal),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("membership changes tell every member and the member who left", async () => {
  const fixture = await makeFeedFixture(4, 2);
  try {
    const { control, group, signal, groups } = fixture;
    const [owner, first, second, joiner] = fixture.userIds;
    const members = (ids: readonly string[], wrote: number) =>
      each(ids, wrote, "group_members");
    await expectWrites(
      control,
      group.groupId,
      members(fixture.userIds, 1),
      async () => {
        expect((await fixture.join(group.groupId, 3)).kind).toBe("joined");
      },
    );
    await expectWrites(
      control,
      group.groupId,
      members(fixture.userIds, 1),
      () =>
        groups.setRole(
          owner!,
          group.groupId,
          { memberTenantId: first!, role: "admin" },
          signal,
        ),
    );
    await expectWrites(
      control,
      group.groupId,
      members(fixture.userIds, 0),
      () =>
        groups.setRole(
          owner!,
          group.groupId,
          { memberTenantId: first!, role: "admin" },
          signal,
        ),
    );
    await expectWrites(
      control,
      group.groupId,
      members(fixture.userIds, 1),
      () => groups.leave(second!, group.groupId, signal),
    );
    await expectWrites(
      control,
      group.groupId,
      [...members([owner!, first!, joiner!], 1), ...members([second!], 0)],
      () => groups.removeMember(owner!, group.groupId, joiner!, signal),
    );
    await expectWrites(
      control,
      group.groupId,
      members(fixture.userIds, 0),
      () => groups.leave(second!, group.groupId, signal),
    );
  } finally {
    await fixture.cleanup();
  }
});

test("creation tells the owner, and the provisioning batch tells every member of each group it activates", async () => {
  const fixture = await makeGroupsFixture(3);
  try {
    const { control, signal, groups } = fixture;
    const [owner, member, outsider] = fixture.users.map((user) => user.userId);
    await sql`UPDATE tenants SET state = 'pending', schema_version = NULL
      WHERE user_id = ${owner!}`.execute(control.db);
    const created: string[] = [];
    for (const index of [0, 1]) {
      await seedGroupGrant(control, owner!, `feed-grant-${index}`);
      const result = await groups.create(
        owner!,
        { operationId: `feed-create-${index}`, name: `Feed group ${index}` },
        signal,
      );
      if (result.kind !== "created" || result.status !== "provisioning")
        throw new Error("Expected a provisioning group");
      created.push(result.groupId);
    }
    expect(await entriesOf(control, owner!)).toEqual(
      created.map((groupId) => ({ kind: "group_members", groupId })),
    );
    expect((await fixture.join(created[0]!, 1)).kind).toBe("joined");
    const ready = createTenantQueries(control).readyEffects(
      owner!,
      `local-${owner!}`,
      1,
      5000,
    );
    const heads = await headsOf(control, [owner!, member!, outsider!]);
    // A batch that fails after the effects (a lost lease) writes no entry and activates nothing.
    await expect(
      control.batch([
        ...ready,
        sql`INSERT INTO job_lease_guards (job_id, valid) VALUES ('lost-lease', 0)`,
      ]),
    ).rejects.toThrow();
    expect(await headsOf(control, [owner!, member!, outsider!])).toEqual(heads);
    await control.batch(ready);
    const statuses = await control.db
      .selectFrom("groups")
      .select("status")
      .where("id", "in", created)
      .execute();
    expect(statuses.map((row) => row.status)).toEqual(["active", "active"]);
    expect(await headsOf(control, [owner!, member!, outsider!])).toEqual([
      heads[0]! + 2,
      heads[1]! + 1,
      heads[2]!,
    ]);
    expect(await entriesOf(control, owner!, heads[0]!)).toEqual(
      [...created]
        .sort()
        .map((groupId) => ({ kind: "group_entitlement", groupId })),
    );
    expect(await entriesOf(control, member!, heads[1]!)).toEqual([
      { kind: "group_entitlement", groupId: created[0]! },
    ]);
    // Groups already active are not activated again, so a repeat writes nothing.
    await control.batch(ready);
    expect(await headsOf(control, [owner!, member!, outsider!])).toEqual([
      heads[0]! + 2,
      heads[1]! + 1,
      heads[2]!,
    ]);
  } finally {
    await fixture.cleanup();
  }
});
