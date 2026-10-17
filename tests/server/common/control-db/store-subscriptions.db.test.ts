import { expect, test } from "bun:test";
import { entriesOf, headOf } from "../../../support/change-feed";
import {
  DAY_MS,
  makeStoreFixture,
  RECOVERY_MS,
  SIGNAL,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// A store subscription funds a Space (P3-19, C129): purchase makes a Space available, creating it consumes
// that, and the subscription's state then pauses, restores or ends the Space (C38, C49).
test("a purchase makes one Space available, creating it consumes the grant, and a repeat changes nothing", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner } = fixture;
    const first = await store.apply(
      snapshotOf(owner),
      { eventId: "event-1", groupId: null },
      SIGNAL,
    );
    expect(first.duplicate).toBe(false);
    expect(first.subscription).toMatchObject({
      store: "app_store",
      productId: "space1.personal",
      plan: "personal",
      slot: 1,
      state: "active",
      groupId: null,
      spaceAvailable: true,
    });
    const again = await store.apply(
      snapshotOf(owner),
      { eventId: "event-1", groupId: null },
      SIGNAL,
    );
    expect(again.duplicate).toBe(true);
    expect(again.subscription?.id).toBe(first.subscription?.id);
    const grants = await fixture.control.db
      .selectFrom("pilot_grants")
      .select("id")
      .where("tenant_id", "=", owner)
      .execute();
    expect(grants).toHaveLength(1);
    const created = await fixture.groups.create(
      owner,
      { operationId: "create-1", name: "Store Space" },
      SIGNAL,
    );
    expect(created).toMatchObject({ kind: "created", status: "active" });
    const listed = await store.list(owner, { limit: 10 });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      groupId: "groupId" in created ? created.groupId : null,
      spaceAvailable: false,
    });
    // A second Space needs a second subscription.
    expect(
      (
        await fixture.groups.create(
          owner,
          { operationId: "create-2", name: "Another" },
          SIGNAL,
        )
      ).kind,
    ).toBe("entitlement_required");
  } finally {
    await fixture.cleanup();
  }
});

test("a subscription that stops paying pauses its Space for 30 days from the end of paid access, and a renewal restores it", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock, control } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    const before = await fixture.spaceOf(groupId);
    expect(before).toMatchObject({ status: "active", active: 1 });
    const feedBefore = await headOf(control, owner);
    // The store reports the period ended (an EXPIRED notification, after the clock passed it).
    const end = 1000 + 30 * DAY_MS;
    clock.set(end + 60_000);
    const lapsed = await store.apply(
      snapshotOf(owner, {
        state: "lapsed",
        accessUntil: end,
        eventAt: end + 1000,
      }),
      { eventId: "event-expired", groupId: null },
      SIGNAL,
    );
    expect(lapsed.subscription).toMatchObject({
      state: "lapsed",
      spaceAvailable: false,
      groupId,
    });
    const paused = await fixture.spaceOf(groupId);
    expect(paused).toMatchObject({
      status: "paused",
      active: 0,
      recoveryUntil: end + RECOVERY_MS,
    });
    expect(paused.epoch).toBe(before.epoch + 1);
    // Each member's feed moved and names the Space (C120).
    expect(await headOf(control, owner)).toBeGreaterThan(feedBefore);
    expect(await entriesOf(control, owner, feedBefore)).toContainEqual({
      kind: "group_entitlement",
      groupId,
    });
    // The same event again is recognised and changes nothing.
    const twice = await store.apply(
      snapshotOf(owner, {
        state: "lapsed",
        accessUntil: end,
        eventAt: end + 1000,
      }),
      { eventId: "event-expired", groupId: null },
      SIGNAL,
    );
    expect(twice.duplicate).toBe(true);
    expect((await fixture.spaceOf(groupId)).epoch).toBe(paused.epoch);
    // Renewed before the recovery period ended.
    clock.set(end + 10 * DAY_MS);
    await store.apply(
      snapshotOf(owner, {
        accessUntil: end + 30 * DAY_MS,
        eventAt: end + 10 * DAY_MS,
      }),
      { eventId: "event-renewed", groupId: null },
      SIGNAL,
    );
    const restored = await fixture.spaceOf(groupId);
    expect(restored).toMatchObject({
      status: "active",
      active: 1,
      recoveryUntil: null,
    });
    expect(restored.epoch).toBe(paused.epoch + 1);
  } finally {
    await fixture.cleanup();
  }
});

test("a grace period keeps the Space active until it ends, and an older event never undoes a newer one", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    const end = 1000 + 30 * DAY_MS;
    clock.set(end + DAY_MS);
    // The renewal payment failed: the store gives a 16-day grace period.
    await store.apply(
      snapshotOf(owner, {
        state: "grace",
        accessUntil: end + 16 * DAY_MS,
        eventAt: end + 1000,
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
    // A late, older "active" event is ignored: it would shorten nothing and restore nothing.
    const stale = await store.apply(
      snapshotOf(owner, { eventAt: 5000 }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(stale.subscription).toMatchObject({
      state: "grace",
      accessUntil: end + 16 * DAY_MS,
    });
    // The grace period passes with no payment.
    clock.set(end + 17 * DAY_MS);
    await store.apply(
      snapshotOf(owner, {
        state: "grace",
        accessUntil: end + 16 * DAY_MS,
        eventAt: end + 17 * DAY_MS,
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "paused",
      recoveryUntil: end + 16 * DAY_MS + RECOVERY_MS,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a refund pauses the Space at once and takes back a grant no Space used", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock, control } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    // A second subscription whose grant is still waiting.
    await store.apply(
      snapshotOf(owner, { storeRef: "original-2", productId: "space.yearly" }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    const waiting = () =>
      control.db
        .selectFrom("pilot_grants")
        .select("id")
        .where("tenant_id", "=", owner)
        .where("consumed_group_id", "is", null)
        .execute();
    expect(await waiting()).toHaveLength(1);
    clock.set(DAY_MS);
    const refunded = await store.apply(
      snapshotOf(owner, {
        state: "refunded",
        accessUntil: DAY_MS,
        eventAt: DAY_MS,
      }),
      { eventId: "refund-1", groupId: null },
      SIGNAL,
    );
    expect(refunded.subscription?.state).toBe("refunded");
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "paused",
      active: 0,
      recoveryUntil: DAY_MS + RECOVERY_MS,
    });
    await store.apply(
      snapshotOf(owner, {
        storeRef: "original-2",
        state: "revoked",
        accessUntil: DAY_MS,
        eventAt: DAY_MS,
      }),
      { eventId: "revoke-2", groupId: null },
      SIGNAL,
    );
    expect(await waiting()).toHaveLength(0);
    expect(
      (
        await fixture.groups.create(
          owner,
          { operationId: "after-refund", name: "No funds" },
          SIGNAL,
        )
      ).kind,
    ).toBe("entitlement_required");
  } finally {
    await fixture.cleanup();
  }
});

test("a new subscription bought for a paused Space restores it, and a Space funded by a pilot grant is left alone", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    const end = 1000 + 30 * DAY_MS;
    clock.set(end + DAY_MS);
    await store.apply(
      snapshotOf(owner, { state: "lapsed", accessUntil: end, eventAt: end }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect((await fixture.spaceOf(groupId)).status).toBe("paused");
    // Another person cannot fund it, and a Space needs the owner.
    const stranger = fixture.users[1]!.userId;
    const refused = await store.apply(
      snapshotOf(stranger, {
        store: "google_play",
        storeRef: "token-stranger",
        accessUntil: end + 60 * DAY_MS,
        eventAt: end + DAY_MS,
      }),
      { eventId: null, groupId },
      SIGNAL,
    );
    expect(refused.subscription).toMatchObject({
      groupId: null,
      spaceAvailable: true,
    });
    expect((await fixture.spaceOf(groupId)).status).toBe("paused");
    // The owner buys a Google Play subscription for it.
    const bought = await store.apply(
      snapshotOf(owner, {
        store: "google_play",
        storeRef: "token-owner",
        productId: "space",
        accessUntil: end + 60 * DAY_MS,
        eventAt: end + DAY_MS,
      }),
      { eventId: null, groupId },
      SIGNAL,
    );
    expect(bought.subscription).toMatchObject({
      groupId,
      spaceAvailable: false,
    });
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
    // Asking again for the same purchase is harmless, and a funded Space takes no second subscription.
    const repeat = await store.apply(
      snapshotOf(owner, {
        store: "google_play",
        storeRef: "token-owner",
        productId: "space",
        accessUntil: end + 60 * DAY_MS,
        eventAt: end + DAY_MS,
      }),
      { eventId: null, groupId },
      SIGNAL,
    );
    expect(repeat.subscription?.groupId).toBe(groupId);
    const third = await store.apply(
      snapshotOf(owner, {
        store: "google_play",
        storeRef: "token-third",
        accessUntil: end + 90 * DAY_MS,
        eventAt: end + DAY_MS,
      }),
      { eventId: null, groupId },
      SIGNAL,
    );
    expect(third.subscription?.groupId).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("a subscription delivered without a Space, then sent again for a paused one (Resubscribe), funds that Space and gives up the spare one", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    const end = 1000 + 30 * DAY_MS;
    clock.set(end + DAY_MS);
    await store.apply(
      snapshotOf(owner, { state: "lapsed", accessUntil: end, eventAt: end }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect((await fixture.spaceOf(groupId)).status).toBe("paused");
    // The app delivered the new purchase held by the store as a restore does, with no Space named: it is a spare one.
    const fresh = snapshotOf(owner, {
      store: "google_play",
      storeRef: "token-resubscribed",
      productId: "space",
      accessUntil: end + 60 * DAY_MS,
      eventAt: end + DAY_MS,
    });
    const delivered = await store.apply(
      fresh,
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(delivered.subscription).toMatchObject({
      groupId: null,
      spaceAvailable: true,
    });
    expect((await fixture.spaceOf(groupId)).status).toBe("paused");
    // Resubscribe sends the same purchase for the paused Space: it funds it, and no spare Space is left over.
    const resubscribed = await store.apply(
      fresh,
      { eventId: null, groupId },
      SIGNAL,
    );
    expect(resubscribed.subscription).toMatchObject({
      groupId,
      spaceAvailable: false,
    });
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
    const spare = await fixture.control.db
      .selectFrom("pilot_grants")
      .select("id")
      .where("tenant_id", "=", owner)
      .where("consumed_group_id", "is", null)
      .execute();
    expect(spare).toEqual([]);
    const second = await fixture.groups.create(
      owner,
      { operationId: "second-space", name: "Second" },
      SIGNAL,
    );
    expect(second.kind).not.toBe("created");
  } finally {
    await fixture.cleanup();
  }
});

test("a replacement purchase token carries over the Space, so the old token ending does not pause it", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, clock } = fixture;
    const { groupId } = await fixture.subscribeAndCreate(
      snapshotOf(owner, { store: "google_play", storeRef: "token-old" }),
    );
    clock.set(DAY_MS);
    const replaced = await store.apply(
      snapshotOf(owner, {
        store: "google_play",
        storeRef: "token-new",
        productId: "space.plus",
        replaces: "token-old",
        accessUntil: 60 * DAY_MS,
        eventAt: DAY_MS,
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(replaced.subscription).toMatchObject({
      groupId,
      spaceAvailable: false,
    });
    await store.apply(
      snapshotOf(owner, {
        store: "google_play",
        storeRef: "token-old",
        state: "lapsed",
        accessUntil: DAY_MS,
        eventAt: DAY_MS + 1,
      }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(await fixture.spaceOf(groupId)).toMatchObject({
      status: "active",
      active: 1,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a deleted account's subscription records nothing, and a subscription outlives a Space its owner deleted", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { store, owner, control } = fixture;
    const { groupId } = await fixture.subscribeAndCreate();
    expect(await fixture.groups.delete(owner, groupId, SIGNAL)).toEqual({
      kind: "deleted",
    });
    // The paid subscription funds a new Space now: its deleted one funds nothing.
    const afterDelete = await store.apply(
      snapshotOf(owner, { eventAt: 2000 }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(afterDelete.subscription).toMatchObject({
      groupId: null,
      spaceAvailable: true,
    });
    const created = await fixture.groups.create(
      owner,
      { operationId: "second-space", name: "Second Space" },
      SIGNAL,
    );
    expect(created.kind).toBe("created");
    const listed = await store.list(owner, { limit: 10 });
    expect(listed.items[0]?.groupId).toBe(
      "groupId" in created ? created.groupId : null,
    );
    // A deleted account gets no subscription.
    const gone = fixture.users[2]!.userId;
    await control.run(
      control.db
        .updateTable("user")
        .set({ deleted_at: 5 })
        .where("id", "=", gone),
    );
    const ignored = await store.apply(
      snapshotOf(gone, { storeRef: "original-gone" }),
      { eventId: null, groupId: null },
      SIGNAL,
    );
    expect(ignored.subscription).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});
