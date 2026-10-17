import { expect, test } from "bun:test";
import { seedGroupGrant } from "../../../support/groups-fixture";
import {
  DAY_MS,
  makeStoreFixture,
  RECOVERY_MS,
  SIGNAL,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// The billing sweeps' queries (P3-19): subscriptions whose paid period ended are claimed once per interval, Spaces
// paused for 30 days are expired, and old notification ids are removed, each in bounded batches.
const END = 1000 + 30 * DAY_MS;

test("a subscription whose period ended is claimed once per interval, and only while it still reads as paying", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock } = fixture;
    await fixture.subscribeAndCreate(snapshotOf(owner));
    await store.apply(
      snapshotOf(fixture.users[1]!.userId, {
        storeRef: "other",
        accessUntil: END + 10 * DAY_MS,
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    const hour = 60 * 60 * 1000;
    expect(await store.claimDue(10, clock.now() - hour, SIGNAL)).toEqual([]);
    clock.set(END + 1);
    const claimed = await store.claimDue(10, clock.now() - hour, SIGNAL);
    expect(claimed).toEqual([
      {
        id: expect.any(String),
        store: "app_store",
        storeRef: "original-1",
        tenantId: owner,
        productId: "space1.personal",
        plan: "personal",
        slot: 1,
        state: "active",
        accessUntil: END,
        periodStart: END - 30 * DAY_MS,
        periodEnd: END,
        eventAt: 1000,
      },
    ]);
    // Another replica's sweep right after finds it claimed; an hour later it is due to be asked again.
    expect(await store.claimDue(10, clock.now() - hour, SIGNAL)).toEqual([]);
    clock.advance(hour + 1);
    expect(await store.claimDue(10, clock.now() - hour, SIGNAL)).toHaveLength(
      1,
    );
    // Once it reads as lapsed it is not due.
    await store.apply(
      snapshotOf(owner, { state: "lapsed", accessUntil: END, eventAt: END }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    clock.advance(2 * hour);
    expect(await store.claimDue(10, clock.now() - hour, SIGNAL)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("a deleted account's subscription is never claimed", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock, control } = fixture;
    await store.apply(
      snapshotOf(owner),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    await control.run(
      control.db
        .updateTable("user")
        .set({ deleted_at: 5 })
        .where("id", "=", owner),
    );
    clock.set(END + 1);
    expect(await store.claimDue(10, clock.now(), SIGNAL)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("a claim takes at most the limit, oldest period first", async () => {
  const fixture = await makeStoreFixture(4);
  try {
    const { store, clock } = fixture;
    for (const [index, ends] of [3, 1, 2].entries())
      await store.apply(
        snapshotOf(fixture.users[index]!.userId, {
          storeRef: `ref-${index}`,
          accessUntil: 1000 + ends * DAY_MS,
        }),
        { eventId: null, groupId: null },
        SIGNAL,
      );
    clock.set(1000 + 10 * DAY_MS);
    const claimed = await store.claimDue(2, clock.now(), SIGNAL);
    expect(claimed.map((one) => one.storeRef)).toEqual(["ref-1", "ref-2"]);
  } finally {
    await fixture.cleanup();
  }
});

test("a Space is expired 30 days after its paid access ended, unless a subscription funds it again first", async () => {
  const fixture = await makeStoreFixture(4);
  try {
    const { store, clock, control } = fixture;
    const [first, second] = [
      fixture.users[0]!.userId,
      fixture.users[1]!.userId,
    ];
    const lapsed = await fixture.subscribeAndCreate(snapshotOf(first));
    const renewed = await fixture.subscribeAndCreate(
      snapshotOf(second, { storeRef: "original-2" }),
      "create-second",
    );
    clock.set(END + DAY_MS);
    for (const [tenant, ref] of [
      [first, "original-1"],
      [second, "original-2"],
    ] as const)
      await store.apply(
        snapshotOf(tenant, {
          storeRef: ref,
          state: "lapsed",
          accessUntil: END,
          eventAt: END,
        }),
        { eventId: null, groupId: null },
        SIGNAL,
      );
    expect((await fixture.spaceOf(lapsed.groupId)).status).toBe("paused");
    expect(await store.expire(10, SIGNAL)).toBe(0);
    // Just before the 30 days end the second renews.
    clock.set(END + RECOVERY_MS - 1);
    await store.apply(
      snapshotOf(second, {
        storeRef: "original-2",
        accessUntil: END + 90 * DAY_MS,
        eventAt: clock.now(),
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect((await fixture.spaceOf(renewed.groupId)).status).toBe("active");
    // The first Space's 30 days end: it is expired like a deletion, in one batch.
    clock.set(END + RECOVERY_MS);
    expect(await store.expire(10, SIGNAL)).toBe(1);
    expect(await fixture.spaceOf(lapsed.groupId)).toMatchObject({
      status: "expired",
      deleted: true,
      recoveryUntil: null,
      active: 0,
    });
    expect((await fixture.groups.list(first, { limit: 10 })).items).toEqual([]);
    expect(
      (await fixture.groups.list(second, { limit: 10 })).items,
    ).toHaveLength(1);
    expect(await store.expire(10, SIGNAL)).toBe(0);
    // A renewal that arrives after expiry cannot restore it; the subscription funds a new Space.
    const late = await store.apply(
      snapshotOf(first, {
        accessUntil: END + 90 * DAY_MS,
        eventAt: clock.now(),
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(late.subscription).toMatchObject({
      groupId: null,
      spaceAvailable: true,
    });
    expect((await fixture.spaceOf(lapsed.groupId)).status).toBe("expired");
    // The group's memberships are removed by the same disposal as a deleted group's.
    const members = await control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .where("group_id", "=", lapsed.groupId)
      .execute();
    expect(members).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test("a sweep expires at most its limit of Spaces, the soonest first", async () => {
  const fixture = await makeStoreFixture(4);
  try {
    const { store, clock } = fixture;
    const spaces: { groupId: string; tenant: string }[] = [];
    for (const [index, ends] of [3, 1, 2].entries()) {
      const tenant = fixture.users[index]!.userId;
      const bought = await fixture.subscribeAndCreate(
        snapshotOf(tenant, {
          storeRef: `ref-${index}`,
          accessUntil: 1000 + ends * DAY_MS,
        }),
        `create-${index}`,
      );
      spaces.push({ groupId: bought.groupId, tenant });
    }
    clock.set(1000 + 3 * DAY_MS + 1);
    for (const [index, ends] of [3, 1, 2].entries())
      await store.apply(
        snapshotOf(spaces[index]!.tenant, {
          storeRef: `ref-${index}`,
          state: "lapsed",
          accessUntil: 1000 + ends * DAY_MS,
          eventAt: clock.now(),
        }),
        { eventId: null, groupId: null },
        SIGNAL,
      );
    clock.set(1000 + 3 * DAY_MS + RECOVERY_MS + 1);
    expect(await store.expire(2, SIGNAL)).toBe(2);
    expect((await fixture.spaceOf(spaces[1]!.groupId)).status).toBe("expired");
    expect((await fixture.spaceOf(spaces[2]!.groupId)).status).toBe("expired");
    expect((await fixture.spaceOf(spaces[0]!.groupId)).status).toBe("paused");
    expect(await store.expire(2, SIGNAL)).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("notification ids are removed after their retention, a batch at a time", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock, control } = fixture;
    for (let index = 0; index < 5; index++) {
      clock.set(1000 + index);
      await store.apply(
        snapshotOf(owner, { eventAt: 1000 + index }),
        { eventId: `event-${index}`, groupId: null },
        SIGNAL,
      );
    }
    const count = async () =>
      (await control.db.selectFrom("store_events").select("event_id").execute())
        .length;
    expect(await count()).toBe(5);
    expect(await store.pruneEvents(1000, 10, SIGNAL)).toBe(0);
    expect(await store.pruneEvents(1004, 2, SIGNAL)).toBe(2);
    expect(await store.pruneEvents(1004, 2, SIGNAL)).toBe(2);
    expect(await store.pruneEvents(1004, 2, SIGNAL)).toBe(0);
    expect(await count()).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("a Space funded by a pilot grant is never paused by an unrelated subscription ending", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock } = fixture;
    // The pilot grant is older than the subscription's, so it funds the Space.
    const pilot = await fixture.createGroup();
    clock.set(2000);
    await store.apply(
      snapshotOf(owner, { eventAt: 2000 }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    clock.set(END + DAY_MS);
    await store.apply(
      snapshotOf(owner, { state: "lapsed", accessUntil: END, eventAt: END }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(await fixture.spaceOf(pilot.groupId)).toMatchObject({
      status: "active",
      active: 1,
      recoveryUntil: null,
    });
    // Nor can that subscription be bought for it.
    await seedGroupGrant(fixture.control, owner, "unused-grant");
    const bound = await store.apply(
      snapshotOf(owner, {
        storeRef: "original-2",
        accessUntil: END + 90 * DAY_MS,
        eventAt: END + DAY_MS,
      }),
      { eventId: null, groupId: pilot.groupId },
      SIGNAL,
    );
    expect(bound.subscription?.groupId).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});
