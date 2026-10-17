import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import {
  makeGroupsFixture,
  seedFutureGroupChat,
  seedGroupChats,
  seedGroupGrant,
} from "../../../support/groups-fixture";

// A new Space and its first chats commit as one batch (C131): a retry never makes a second Space, and
// a refused or killed creation never leaves a Space without the chats that were picked.

async function assignments(control: ControlDb, groupId: string) {
  return control.db
    .selectFrom("group_assignments")
    .select(["mode", "chat_key", "owner_tenant_id"])
    .where("group_id", "=", groupId)
    .orderBy("chat_key")
    .execute();
}

async function feedKinds(control: ControlDb, userId: string) {
  return (
    await control.db
      .selectFrom("change_entries")
      .select("kind")
      .where("user_id", "=", userId)
      .orderBy("kind")
      .execute()
  ).map((row) => row.kind);
}

test("Select All commits with the group: one assignment row, one more epoch, and the owner's feed hears of the chats", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const owner = fixture.users[0]!.userId;
    await seedGroupGrant(fixture.control, owner, "grant-all");
    const created = await fixture.groups.create(
      owner,
      {
        operationId: "all-operation",
        name: "Everything",
        selection: { mode: "all" },
      },
      fixture.signal,
    );
    if (created.kind !== "created") throw new Error("Expected a new group");
    // Entitlement and membership advance the epoch twice; the selection once more.
    expect(created).toMatchObject({ status: "active", accessEpoch: 3 });
    expect(await assignments(fixture.control, created.groupId)).toEqual([
      { mode: "select_all", chat_key: null, owner_tenant_id: owner },
    ]);
    expect(await feedKinds(fixture.control, owner)).toEqual([
      "group_chats",
      "group_entitlement",
      "group_members",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a picked list commits exactly the picked chats and leaves the others out", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const owner = fixture.users[0]!.userId;
    const keys = await seedGroupChats(fixture.control, owner, 5);
    await seedGroupGrant(fixture.control, owner, "grant-list");
    const picked = [keys[3]!, keys[1]!];
    const created = await fixture.groups.create(
      owner,
      {
        operationId: "list-operation",
        name: "Two chats",
        selection: { mode: "explicit", chatKeys: picked },
      },
      fixture.signal,
    );
    if (created.kind !== "created") throw new Error("Expected a new group");
    expect(await assignments(fixture.control, created.groupId)).toEqual(
      [...picked].sort().map((chat_key) => ({
        mode: "chat",
        chat_key,
        owner_tenant_id: owner,
      })),
    );
    const read = await fixture.control.db
      .selectFrom("group_assignments")
      .select("id")
      .where("group_id", "=", created.groupId)
      .execute();
    expect(new Set(read.map((row) => row.id)).size).toBe(2);
  } finally {
    await fixture.cleanup();
  }
});

test("a chat the owner has not registered refuses the whole creation and consumes nothing", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const owner = fixture.users[0]!.userId;
    const keys = await seedGroupChats(fixture.control, owner, 2);
    await seedGroupGrant(fixture.control, owner, "grant-unknown");
    const unregistered = "f".repeat(64);
    expect(
      await fixture.groups.create(
        owner,
        {
          operationId: "unknown-operation",
          name: "Missing chat",
          selection: {
            mode: "explicit",
            chatKeys: [keys[0]!, unregistered],
          },
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "unknown_chat" });
    for (const table of [
      "groups",
      "group_members",
      "group_assignments",
      "group_creation_operations",
      "entitlements",
      "change_entries",
    ] as const)
      expect(
        await fixture.control.db.selectFrom(table).selectAll().execute(),
      ).toHaveLength(0);
    // The grant is still there: the same operation succeeds once the chat is registered.
    expect(
      await fixture.control.db
        .selectFrom("pilot_grants")
        .select("consumed_group_id")
        .execute(),
    ).toEqual([{ consumed_group_id: null }]);
    // Another owner's chat is no more registered for this owner than an unknown one.
    const stranger = "e".repeat(64);
    await seedFutureGroupChat(
      fixture.control,
      fixture.users[1]!.userId,
      stranger,
    );
    expect(
      await fixture.groups.create(
        owner,
        {
          operationId: "stranger-operation",
          name: "Someone else's chat",
          selection: { mode: "explicit", chatKeys: [stranger] },
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "unknown_chat" });
  } finally {
    await fixture.cleanup();
  }
});

test("a replay of the operation returns the Space as it is and adds no assignment, epoch or feed entry", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const owner = fixture.users[0]!.userId;
    const keys = await seedGroupChats(fixture.control, owner, 3);
    await seedGroupGrant(fixture.control, owner, "grant-replay");
    const input = {
      operationId: "replay-operation",
      name: "Replayed",
      selection: { mode: "explicit" as const, chatKeys: [keys[0]!, keys[2]!] },
    };
    const first = await fixture.groups.create(owner, input, fixture.signal);
    if (first.kind !== "created") throw new Error("Expected a new group");
    const feed = await fixture.control.db
      .selectFrom("change_feeds")
      .select("head_seq")
      .where("user_id", "=", owner)
      .executeTakeFirstOrThrow();
    const replay = await fixture.groups.create(owner, input, fixture.signal);
    expect(replay).toEqual({ ...first, kind: "existing" });
    expect(await assignments(fixture.control, first.groupId)).toHaveLength(2);
    expect(
      await fixture.control.db
        .selectFrom("change_feeds")
        .select("head_seq")
        .where("user_id", "=", owner)
        .executeTakeFirstOrThrow(),
    ).toEqual(feed);
    // A replay that names other chats still returns the Space it made: the first request decided.
    const other = await fixture.groups.create(
      owner,
      {
        ...input,
        selection: { mode: "explicit", chatKeys: [keys[1]!] },
      },
      fixture.signal,
    );
    expect(other).toEqual({ ...first, kind: "existing" });
    expect(await assignments(fixture.control, first.groupId)).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});

test("a Space whose owner still needs a database commits its chats and its provisioning job together", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const owner = fixture.users[0]!.userId;
    await fixture.control.run(
      fixture.control.db.deleteFrom("tenants").where("user_id", "=", owner),
    );
    const keys = await seedGroupChats(fixture.control, owner, 3);
    await seedGroupGrant(fixture.control, owner, "grant-provisioning");
    const created = await fixture.groups.create(
      owner,
      {
        operationId: "provisioning-operation",
        name: "Waiting",
        selection: { mode: "explicit", chatKeys: keys },
      },
      fixture.signal,
    );
    if (created.kind !== "created") throw new Error("Expected a new group");
    expect(created.status).toBe("provisioning");
    expect(await assignments(fixture.control, created.groupId)).toHaveLength(3);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["kind", "state"])
        .execute(),
    ).toEqual([{ kind: "provision_tenant", state: "queued" }]);
    expect(await fixture.groups.readStatus(owner, created.groupId)).toEqual({
      status: "provisioning",
      accessEpoch: 3,
    });
    expect(
      await fixture.groups.readStatus(
        fixture.users[1]!.userId,
        created.groupId,
      ),
    ).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("a full queue refuses a creation with a picked list atomically, then accepts the same operation", async () => {
  const fixture = await makeGroupsFixture(3, 1);
  try {
    const owner = fixture.users[0]!.userId;
    await fixture.control.run(
      fixture.control.db.deleteFrom("tenants").where("user_id", "=", owner),
    );
    const keys = await seedGroupChats(fixture.control, owner, 2);
    await seedGroupGrant(fixture.control, owner, "grant-capacity");
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "capacity-blocker",
        priority: 0,
        payload: { tenantId: fixture.users[1]!.userId },
      },
      fixture.signal,
    );
    const input = {
      operationId: "capacity-operation",
      name: "Busy",
      selection: { mode: "explicit" as const, chatKeys: keys },
    };
    expect(await fixture.groups.create(owner, input, fixture.signal)).toEqual({
      kind: "capacity_exhausted",
    });
    expect(
      await fixture.control.db
        .selectFrom("group_assignments")
        .selectAll()
        .execute(),
    ).toHaveLength(0);
    const blocker = await fixture.jobs.claim(
      { owner: "capacity-fixture", kinds: ["apply_outbox"], leaseMs: 100 },
      fixture.signal,
    );
    if (blocker === null) throw new Error("Expected the blocker");
    await fixture.jobs.complete(
      {
        jobId: blocker.id,
        owner: "capacity-fixture",
        leaseGeneration: blocker.lease_generation,
        resultSummary: {},
      },
      fixture.signal,
    );
    const accepted = await fixture.groups.create(owner, input, fixture.signal);
    expect(accepted.kind).toBe("created");
    if (accepted.kind === "created")
      expect(await assignments(fixture.control, accepted.groupId)).toHaveLength(
        2,
      );
  } finally {
    await fixture.cleanup();
  }
});
