import { expect, test } from "bun:test";
import {
  makeGroupsFixture,
  seedGroupGrant,
} from "../../../support/groups-fixture";

test("auth users have no automatic server All Chats group and a ready owner activates a new paid group", async () => {
  const fixture = await makeGroupsFixture();
  try {
    expect(
      await fixture.control.db.selectFrom("groups").select("id").execute(),
    ).toHaveLength(0);
    expect(
      await fixture.groups.list(fixture.users[0]!.userId, { limit: 10 }),
    ).toEqual({ kind: "listed", items: [], next: null });
    const created = await fixture.createGroup();
    expect(created.status).toBe("active");
    expect(created.accessEpoch).toBe(2);
    expect(
      await fixture.control.db.selectFrom("jobs").select("id").execute(),
    ).toHaveLength(0);
    const group = await fixture.control.db
      .selectFrom("groups")
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(group.owner_tenant_id).toBe(fixture.users[0]!.userId);
    expect(
      await fixture.control.db
        .selectFrom("group_members")
        .select("role")
        .execute(),
    ).toEqual([{ role: "owner" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("each member lists the Space with the plan of its entitlement terms, whoever funds it, so a pilot grant's plan can be named", async () => {
  const fixture = await makeGroupsFixture(2);
  try {
    const { groupId } = await fixture.createGroup();
    await fixture.join(groupId, 1);
    // An operator raises the grant's plan: every member's list says so.
    await fixture.control.db
      .updateTable("entitlements")
      .set({ plan: "team" })
      .where("group_id", "=", groupId)
      .execute();
    for (const user of fixture.users) {
      const page = await fixture.groups.list(user.userId, { limit: 10 });
      expect(page.items.map((item) => [item.groupId, item.plan])).toEqual([
        [groupId, "team"],
      ]);
    }
  } finally {
    await fixture.cleanup();
  }
});

test("paid creation replays one operation without consuming another grant and rejects conflicting names", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const created = await fixture.createGroup();
    const owner = fixture.users[0]!.userId;
    await seedGroupGrant(fixture.control, owner, "second-grant");
    const replay = await fixture.groups.create(
      owner,
      { operationId: "create-group", name: "Synthetic paid group" },
      fixture.signal,
    );
    expect(replay).toEqual({ ...created, kind: "existing" });
    expect(
      await fixture.groups.create(
        owner,
        { operationId: "create-group", name: "Different group" },
        fixture.signal,
      ),
    ).toEqual({ kind: "operation_conflict" });
    const fresh = await fixture.groups.create(
      owner,
      { operationId: "second-operation", name: "Synthetic paid group" },
      fixture.signal,
    );
    expect(fresh.kind).toBe("created");
    if (fresh.kind !== "created") throw new Error("Expected a new paid group");
    expect(fresh.groupId === created.groupId).toBe(false);
    expect(
      await fixture.control.db.selectFrom("groups").select("id").execute(),
    ).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent creation consumes one grant once and leaves rejected operations without group rows", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const owner = fixture.users[0]!.userId;
    expect(
      await fixture.groups.create(
        owner,
        { operationId: "no-grant", name: "No grant" },
        fixture.signal,
      ),
    ).toEqual({ kind: "entitlement_required" });
    await seedGroupGrant(fixture.control, owner, "one-grant");
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        fixture.groups.create(
          owner,
          { operationId: `operation-${index}`, name: "Synthetic paid group" },
          fixture.signal,
        ),
      ),
    );
    expect(results.filter((result) => result.kind === "created")).toHaveLength(
      1,
    );
    expect(
      results.filter((result) => result.kind === "entitlement_required"),
    ).toHaveLength(9);
    expect(
      await fixture.control.db.selectFrom("groups").select("id").execute(),
    ).toHaveLength(1);
    expect(
      await fixture.control.db
        .selectFrom("entitlements")
        .select("group_id")
        .execute(),
    ).toHaveLength(1);
    expect(
      await fixture.control.db
        .selectFrom("group_creation_operations")
        .select("group_id")
        .execute(),
    ).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});
