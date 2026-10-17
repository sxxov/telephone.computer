import { STORE_PLANS } from "@common/contracts/plans";
import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import { entriesOf, headOf } from "../../../support/change-feed";
import { seedGroupGrant } from "../../../support/groups-fixture";
import {
  DAY_MS,
  makeStoreFixture,
  SIGNAL,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// What an entitlement carries and where it comes from (BP-01, C134): the plan, its seats and monthly messages,
// the store billing period and the funding source. A store event writes them to the Spaces it funds; an operator
// grant carries its own; nothing reads the store to know them.
const NONE = { eventId: null, groupId: null };
const PERIOD = 30 * DAY_MS;

async function termsOf(control: ControlDb, groupId: string) {
  const row = await control.db
    .selectFrom("entitlements")
    .select([
      "plan",
      "seats",
      "monthly_messages",
      "period_start",
      "period_end",
      "source",
    ])
    .where("group_id", "=", groupId)
    .executeTakeFirstOrThrow();
  return row;
}

const PERSONAL = {
  plan: "personal",
  seats: STORE_PLANS.personal.seats,
  monthly_messages: STORE_PLANS.personal.monthlyMessages,
  source: "store",
} as const;

test("a purchase's grant, and the Space made from it, carry the plan, its seats and messages, and the store period", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, control, store } = fixture;
    const bought = await store.apply(
      snapshotOf(owner, { plan: "team", slot: 2, productId: "space2.team" }),
      NONE,
      SIGNAL,
    );
    expect(bought.subscription).toMatchObject({ plan: "team", slot: 2 });
    const grant = await control.db
      .selectFrom("pilot_grants")
      .selectAll()
      .where("tenant_id", "=", owner)
      .executeTakeFirstOrThrow();
    expect(grant).toMatchObject({
      plan: "team",
      seats: 10,
      monthly_messages: 1_000_000,
      period_start: 1000,
      period_end: 1000 + PERIOD,
      source: "store",
    });
    const created = await fixture.groups.create(
      owner,
      { operationId: "team-space", name: "Team Space" },
      SIGNAL,
    );
    if (created.kind !== "created") throw new Error(created.kind);
    expect(await termsOf(control, created.groupId)).toEqual({
      plan: "team",
      seats: 10,
      monthly_messages: 1_000_000,
      period_start: 1000,
      period_end: 1000 + PERIOD,
      source: "store",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an operator grant carries its own plan and no store period, and an older row reads as a Company grant from the operator", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { control, groups } = fixture;
    const [first, second] = [
      fixture.users[1]!.userId,
      fixture.users[2]!.userId,
    ];
    await seedGroupGrant(control, first, "grant-default");
    await control.run(
      control.db.insertInto("pilot_grants").values({
        id: "grant-enterprise",
        tenant_id: second,
        issued_at: 1000,
        consumed_group_id: null,
        plan: "enterprise",
        seats: 250,
        monthly_messages: 7_000_000,
      }),
    );
    for (const [user, name, plan, seats, messages] of [
      [first, "Default", "company", 100, 5_000_000],
      [second, "Enterprise", "enterprise", 250, 7_000_000],
    ] as const) {
      const created = await groups.create(
        user,
        { operationId: `op-${name}`, name },
        SIGNAL,
      );
      if (created.kind !== "created") throw new Error(created.kind);
      expect(await termsOf(control, created.groupId)).toEqual({
        plan,
        seats,
        monthly_messages: messages,
        period_start: null,
        period_end: null,
        source: "operator",
      });
    }
  } finally {
    await fixture.cleanup();
  }
});

test("an upgrade changes the plan of the Space the slot funds at once, tells its members, and keeps it active", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    // A Team Space: its seats hold the owner and a member (a Personal Space has one seat, C134).
    const { groupId } = await fixture.subscribeAndCreate(
      snapshotOf(owner, { plan: "team", productId: "space1.team" }),
    );
    await fixture.join(groupId, 1);
    const member = fixture.users[1]!.userId;
    expect(await termsOf(control, groupId)).toMatchObject({
      plan: "team",
      seats: STORE_PLANS.team.seats,
      source: "store",
    });
    const memberFeed = await headOf(control, member);
    fixture.clock.set(10 * DAY_MS);
    // Apple: the same chain, now on the Company product, with a new period that began at the upgrade.
    const upgraded = await store.apply(
      snapshotOf(owner, {
        productId: "space1.company",
        plan: "company",
        accessUntil: 10 * DAY_MS + PERIOD,
        periodStart: 10 * DAY_MS,
        periodEnd: 10 * DAY_MS + PERIOD,
        eventAt: 10 * DAY_MS,
      }),
      { eventId: "upgrade", groupId: null },
      SIGNAL,
    );
    expect(upgraded.subscription).toMatchObject({ plan: "company", slot: 1 });
    expect(await termsOf(control, groupId)).toEqual({
      plan: "company",
      seats: 100,
      monthly_messages: 5_000_000,
      period_start: 10 * DAY_MS,
      period_end: 10 * DAY_MS + PERIOD,
      source: "store",
    });
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
    // The member's device reads the Space again (C120).
    expect(await headOf(control, member)).toBeGreaterThan(memberFeed);
    expect(await entriesOf(control, member, memberFeed)).toContainEqual({
      kind: "group_entitlement",
      groupId,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a downgrade scheduled for renewal changes nothing until the renewal's transaction, which carries the lower plan and the new period", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    const { groupId } = await fixture.subscribeAndCreate(
      snapshotOf(owner, { plan: "company", productId: "space1.company" }),
    );
    expect((await termsOf(control, groupId)).seats).toBe(100);
    const feed = await headOf(control, owner);
    // The notice that the renewal will be on Team: the transaction is still the Company one.
    fixture.clock.set(5 * DAY_MS);
    const scheduled = await store.apply(
      snapshotOf(owner, {
        plan: "company",
        productId: "space1.company",
        pendingPlan: "team",
        eventAt: 5 * DAY_MS,
      }),
      { eventId: "scheduled", groupId: null },
      SIGNAL,
    );
    expect(await termsOf(control, groupId)).toMatchObject({ plan: "company" });
    expect(await headOf(control, owner)).toBe(feed);
    // The subscription says what takes over, and the list says it too, until the renewal.
    expect(scheduled.subscription).toMatchObject({
      plan: "company",
      pendingPlan: "team",
    });
    expect(
      (await store.list(owner, { limit: 10 })).items.map(
        (one) => one.pendingPlan,
      ),
    ).toEqual(["team"]);
    // The renewal.
    fixture.clock.set(PERIOD + 1000);
    await store.apply(
      snapshotOf(owner, {
        plan: "team",
        productId: "space1.team",
        accessUntil: 2 * PERIOD + 1000,
        periodStart: PERIOD + 1000,
        periodEnd: 2 * PERIOD + 1000,
        eventAt: PERIOD + 1000,
      }),
      { eventId: "renewal", groupId: null },
      SIGNAL,
    );
    expect(await termsOf(control, groupId)).toEqual({
      plan: "team",
      seats: 10,
      monthly_messages: 1_000_000,
      period_start: PERIOD + 1000,
      period_end: 2 * PERIOD + 1000,
      source: "store",
    });
    expect(
      (await store.list(owner, { limit: 10 })).items.map(
        (one) => one.pendingPlan,
      ),
    ).toEqual([null]);
  } finally {
    await fixture.cleanup();
  }
});

test("a Play replacement token gives the Space its plan, the old token ending leaves it, and the newest token wins in either order", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    const old = { store: "google_play", storeRef: "token-old" } as const;
    const { groupId } = await fixture.subscribeAndCreate(
      snapshotOf(owner, { ...old, productId: "space1", plan: "personal" }),
    );
    fixture.clock.set(DAY_MS);
    const replacement = snapshotOf(owner, {
      store: "google_play",
      storeRef: "token-new",
      productId: "space1",
      plan: "company",
      replaces: "token-old",
      accessUntil: DAY_MS + PERIOD,
      eventAt: DAY_MS,
    });
    await store.apply(replacement, NONE, SIGNAL);
    expect(await termsOf(control, groupId)).toMatchObject({
      plan: "company",
      seats: 100,
    });
    // The old token's own late "still active" event does not take the Space back to the smaller plan.
    await store.apply(
      snapshotOf(owner, { ...old, eventAt: DAY_MS - 1 }),
      NONE,
      SIGNAL,
    );
    expect(await termsOf(control, groupId)).toMatchObject({ plan: "company" });
    await store.apply(
      snapshotOf(owner, {
        ...old,
        state: "lapsed",
        accessUntil: DAY_MS,
        eventAt: DAY_MS + 1,
      }),
      NONE,
      SIGNAL,
    );
    expect(await termsOf(control, groupId)).toMatchObject({ plan: "company" });
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a subscription that stopped paying leaves the Space its last terms, and buying again for it, on another plan, gives it that plan", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    const { groupId } = await fixture.subscribeAndCreate(
      snapshotOf(owner, { plan: "team", productId: "space1.team" }),
    );
    fixture.clock.set(PERIOD + DAY_MS);
    await store.apply(
      snapshotOf(owner, {
        plan: "team",
        state: "lapsed",
        accessUntil: 1000 + PERIOD,
        eventAt: PERIOD + DAY_MS,
      }),
      NONE,
      SIGNAL,
    );
    expect(await fixture.spaceOf(groupId)).toMatchObject({ status: "paused" });
    expect(await termsOf(control, groupId)).toMatchObject({
      plan: "team",
      seats: 10,
    });
    // A new Play subscription bought for the paused Space, on the Personal plan.
    fixture.clock.set(PERIOD + 2 * DAY_MS);
    const resubscribed = await store.apply(
      snapshotOf(owner, {
        store: "google_play",
        storeRef: "token-again",
        productId: "space1",
        plan: "personal",
        accessUntil: PERIOD + 2 * DAY_MS + PERIOD,
        eventAt: PERIOD + 2 * DAY_MS,
      }),
      { eventId: null, groupId },
      SIGNAL,
    );
    expect(resubscribed.subscription).toMatchObject({ groupId });
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
    expect(await termsOf(control, groupId)).toMatchObject({
      ...PERSONAL,
      period_start: PERIOD + 2 * DAY_MS,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("an upgrade before the Space is created gives the waiting grant the new plan, and an older event changes nothing", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    await store.apply(snapshotOf(owner), NONE, SIGNAL);
    fixture.clock.set(DAY_MS);
    await store.apply(
      snapshotOf(owner, { plan: "company", eventAt: DAY_MS }),
      NONE,
      SIGNAL,
    );
    // An older event arriving late is not applied to the subscription, so not to the grant either.
    const stale = await store.apply(
      snapshotOf(owner, { plan: "team", eventAt: 500 }),
      NONE,
      SIGNAL,
    );
    expect(stale.subscription).toMatchObject({ plan: "company" });
    const grants = await control.db
      .selectFrom("pilot_grants")
      .select(["plan", "seats", "monthly_messages"])
      .where("tenant_id", "=", owner)
      .execute();
    expect(grants).toEqual([
      { plan: "company", seats: 100, monthly_messages: 5_000_000 },
    ]);
    const created = await fixture.groups.create(
      owner,
      { operationId: "late", name: "Late" },
      SIGNAL,
    );
    if (created.kind !== "created") throw new Error(created.kind);
    expect(await termsOf(control, created.groupId)).toMatchObject({
      plan: "company",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("the list carries each subscription's plan and slot, and one account holds subscriptions in several slots", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { owner, store, control } = fixture;
    await store.apply(
      snapshotOf(owner, { storeRef: "slot-1", eventAt: 1000 }),
      NONE,
      SIGNAL,
    );
    await store.apply(
      snapshotOf(owner, {
        storeRef: "slot-2",
        productId: "space2.company",
        plan: "company",
        slot: 2,
        eventAt: 1001,
      }),
      NONE,
      SIGNAL,
    );
    const listed = await store.list(owner, { limit: 10 });
    expect(
      listed.items.map(({ plan, slot, spaceAvailable }) => ({
        plan,
        slot,
        spaceAvailable,
      })),
    ).toEqual([
      { plan: "company", slot: 2, spaceAvailable: true },
      { plan: "personal", slot: 1, spaceAvailable: true },
    ]);
  } finally {
    await fixture.cleanup();
  }
});
