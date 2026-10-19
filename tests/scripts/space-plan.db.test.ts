import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import { changeSpacePlan } from "../../scripts/owner-run/space-plan";
import { entriesOf, headOf } from "../support/change-feed";
import { makeGroupsFixture } from "../support/groups-fixture";
import { makeStoreFixture } from "../support/store-billing-fixture";
import {
  GROUP,
  makeUsageWorld,
  NOW,
  TENANT,
} from "../support/space-usage-fixture";

// The operator's in-place change of a Space's plan and terms (BP-06, C134, `grant-pilot.ts --group-id`): an
// enterprise Space given more seats or messages, content-free, through the same entitlement every limit reads.

const enterprise = (seats: number, monthlyMessages: number) =>
  ({ plan: "enterprise", seats, monthlyMessages }) as const;

/** Another member of the usage world's Space. */
function addMember(control: ControlDb, tenant: string) {
  return control.db
    .insertInto("group_members")
    .values({ group_id: GROUP, tenant_id: tenant, joined_at: 1 })
    .execute();
}

function entitlementOf(control: ControlDb) {
  return control.db
    .selectFrom("entitlements")
    .select(["plan", "seats", "monthly_messages", "period_start", "source"])
    .where("group_id", "=", GROUP)
    .executeTakeFirstOrThrow();
}

test("an enterprise Space made from a grant is given more seats in place: invitations stop at the new count, and the members' feeds learn of it", async () => {
  const fixture = await makeGroupsFixture(4);
  try {
    const { control, groups, users } = fixture;
    const owner = users[0]!.userId;
    const { groupId } = await fixture.createGroup();
    const invite = (index: number) =>
      groups.invite(
        owner,
        groupId,
        { emails: [users[index]!.email], role: "member" },
        fixture.signal,
      );
    const given = await changeSpacePlan(
      control,
      groupId,
      enterprise(1, 100),
      NOW,
    );
    expect(given).toEqual({
      kind: "changed",
      groupId,
      plan: "enterprise",
      seats: 1,
      monthlyMessages: 100,
      members: 1,
      overSeats: 0,
    });
    // The owner fills the one seat.
    expect(await invite(1)).toEqual({ kind: "seat_limit" });
    const head = await headOf(control, owner);

    const raised = await changeSpacePlan(
      control,
      groupId,
      enterprise(250, 7_000_000),
      NOW,
    );
    expect(raised).toMatchObject({ kind: "changed", seats: 250, members: 1 });
    expect((await invite(1)).kind).toBe("invited");
    // The entitlement and the grant that funds it agree; an operator Space keeps calendar months.
    const terms = {
      plan: "enterprise",
      seats: 250,
      monthly_messages: 7_000_000,
    } as const;
    expect(
      await control.db
        .selectFrom("entitlements")
        .select(["plan", "seats", "monthly_messages", "period_start", "source"])
        .where("group_id", "=", groupId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ ...terms, period_start: null, source: "operator" });
    expect(
      await control.db
        .selectFrom("pilot_grants")
        .select(["plan", "seats", "monthly_messages", "consumed_group_id"])
        .where("consumed_group_id", "=", groupId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ ...terms, consumed_group_id: groupId });
    // The owner's feed names the Space, so the app reads its plan again and parked work resumes (C120).
    expect(await entriesOf(control, owner, head)).toContainEqual({
      kind: "group_entitlement",
      groupId,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a larger quota raises the same month's count in place, with what was used still used, and a member's feed learns of it", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const { control } = world;
    await addMember(control, "member-2");
    await changeSpacePlan(control, GROUP, enterprise(2, 100), NOW);
    const spent = await world.enqueue(100);
    await world.settleWindow({
      owner: spent.jobId,
      jobId: spent.jobId,
      windowKey: spent.window.digest,
      history: false,
      messages: 100,
    });
    expect((await world.enqueue(1)).result.kind).toBe("quota_exhausted");
    const head = await headOf(control, "member-2");

    await changeSpacePlan(control, GROUP, enterprise(2, 7_000_000), NOW);
    expect((await world.enqueue(500)).result.kind).toBe("enqueued");
    const usage = await world.usage();
    expect(usage.periods).toHaveLength(1);
    expect(usage.periods[0]).toMatchObject({ quota: 7_000_000, live: 100 });
    expect(await entriesOf(control, "member-2", head)).toContainEqual({
      kind: "group_entitlement",
      groupId: GROUP,
    });
  } finally {
    await world.cleanup();
  }
});

test("the same terms again change nothing and tell no one", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const { control } = world;
    await changeSpacePlan(control, GROUP, enterprise(5, 1_000), NOW);
    const head = await headOf(control, TENANT);
    const again = await changeSpacePlan(
      control,
      GROUP,
      enterprise(5, 1_000),
      NOW + 1,
    );
    expect(again).toMatchObject({ kind: "unchanged", seats: 5 });
    expect(await headOf(control, TENANT)).toBe(head);
  } finally {
    await world.cleanup();
  }
});

test("a move to a store plan gives the catalogue's terms, and a downgrade below the members keeps everyone and says how many are over", async () => {
  const fixture = await makeGroupsFixture(5);
  try {
    const { control, groups, users } = fixture;
    const owner = users[0]!.userId;
    const { groupId } = await fixture.createGroup();
    expect((await fixture.join(groupId, 1)).kind).toBe("joined");
    expect((await fixture.join(groupId, 2)).kind).toBe("joined");
    const down = await changeSpacePlan(
      control,
      groupId,
      { plan: "personal", seats: 1, monthlyMessages: 50_000 },
      NOW,
    );
    expect(down).toMatchObject({
      kind: "changed",
      plan: "personal",
      seats: 1,
      monthlyMessages: 50_000,
      members: 3,
      overSeats: 2,
    });
    // Everyone stays, the Space reads as over its seats, and no one new fits.
    const members = await control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .where("group_id", "=", groupId)
      .execute();
    expect(members).toHaveLength(3);
    const page = await groups.list(owner, { limit: 10 });
    expect(page.items.map((item) => item.overSeats)).toEqual([2]);
    expect(
      await groups.invite(
        owner,
        groupId,
        { emails: [users[3]!.email], role: "member" },
        fixture.signal,
      ),
    ).toEqual({ kind: "seat_limit" });
  } finally {
    await fixture.cleanup();
  }
});

test("a Space that is missing or deleted is not found, and nothing is written", async () => {
  const world = await makeUsageWorld({ monthly: 100, gift: false });
  try {
    const { control } = world;
    const head = await headOf(control, TENANT);
    expect(
      await changeSpacePlan(
        control,
        "no-such-group",
        enterprise(5, 1_000),
        NOW,
      ),
    ).toEqual({ kind: "no_space" });
    await control.db
      .updateTable("groups")
      .set({ deleted_at: NOW })
      .where("id", "=", GROUP)
      .execute();
    expect(
      await changeSpacePlan(control, GROUP, enterprise(5, 1_000), NOW),
    ).toEqual({ kind: "no_space" });
    expect((await entitlementOf(control)).plan).toBe("personal");
    expect(await headOf(control, TENANT)).toBe(head);
  } finally {
    await world.cleanup();
  }
});

test("a Space a store subscription funds is refused and left as it was, whether it came from a purchase or has one bought for it", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { control, owner } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    const entitlement = () =>
      control.db
        .selectFrom("entitlements")
        .select(["plan", "seats", "monthly_messages", "source"])
        .where("group_id", "=", groupId)
        .executeTakeFirstOrThrow();
    const before = await entitlement();
    expect(before).toMatchObject({ plan: "personal", source: "store" });
    const head = await headOf(control, owner);
    expect(
      await changeSpacePlan(control, groupId, enterprise(250, 7_000_000), 2000),
    ).toEqual({ kind: "store_funded" });
    expect(await entitlement()).toEqual(before);
    expect(await headOf(control, owner)).toBe(head);

    // An operator-funded Space with a subscription bought for it is the store's too: its next event would overwrite.
    await control.db
      .updateTable("entitlements")
      .set({ source: "operator" })
      .where("group_id", "=", groupId)
      .execute();
    expect(
      await changeSpacePlan(control, groupId, enterprise(250, 7_000_000), 2000),
    ).toEqual({ kind: "store_funded" });
    expect((await entitlement()).seats).toBe(before.seats);
  } finally {
    await fixture.cleanup();
  }
});
