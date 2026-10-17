import type { ControlDb } from "@server/common/control-db/client";
import { deleteAccount } from "@server/common/control-db/queries/account-deletion";
import { expect, test } from "bun:test";
import {
  DAY_MS,
  makeStoreFixture,
  SIGNAL,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// Closing a deleted account's Google Play subscription (P3-22): the deletion's batch marks the person's
// subscriptions that still pay, the sweep claims each once per interval, and a mark is cleared only when the store
// was told. The App Store has no such call, and nobody else's subscription is touched.
const HOUR_MS = 60 * 60 * 1000;
const PAID_UNTIL = 1000 + 30 * DAY_MS;

type Fixture = Awaited<ReturnType<typeof makeStoreFixture>>;

/** The payer's Play subscription `ref`, in the state the store last said. */
function play(
  tenantId: string,
  ref: string,
  overrides: Parameters<typeof snapshotOf>[1] = {},
) {
  return snapshotOf(tenantId, {
    store: "google_play",
    storeRef: ref,
    productId: "space",
    accessUntil: PAID_UNTIL,
    ...overrides,
  });
}

async function subscribe(
  store: r<Fixture["store"]>,
  snapshot: r<ReturnType<typeof snapshotOf>>,
) {
  await store.apply(snapshot, { eventId: null, groupId: null }, SIGNAL);
}

async function rows(control: ControlDb) {
  return control.db
    .selectFrom("store_subscriptions")
    .select(["store_ref", "state", "close_requested_at", "checked_at"])
    .orderBy("store_ref")
    .execute();
}

async function seedSubscriptions(fixture: r<Pick<Fixture, "store" | "users">>) {
  const [leaving, staying] = fixture.users.map((entry) => entry.userId) as [
    string,
    string,
  ];
  await subscribe(fixture.store, play(leaving, "play-active"));
  await subscribe(
    fixture.store,
    play(leaving, "play-grace", { state: "grace" }),
  );
  await subscribe(
    fixture.store,
    play(leaving, "play-lapsed", { state: "lapsed", accessUntil: 1000 }),
  );
  // Ended for good: the store took the purchase back.
  for (const state of ["refunded", "revoked"] as const)
    await subscribe(
      fixture.store,
      play(leaving, `play-${state}`, { state, accessUntil: 1000 }),
    );
  await subscribe(
    fixture.store,
    snapshotOf(leaving, { storeRef: "apple-active", store: "app_store" }),
  );
  await subscribe(fixture.store, play(staying, "play-theirs"));
  return { leaving, staying };
}

test("deleting an account marks its Play subscriptions that are not refunded or revoked, a lapsed one too, claimable at once, and nobody else's", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { clock } = fixture;
    const { leaving } = await seedSubscriptions(fixture);
    // The sweep asked the store about it a moment ago: the deletion still makes it claimable.
    clock.set(5000);
    expect(
      await deleteAccount(fixture.control, leaving, clock.now(), SIGNAL),
    ).toEqual({ kind: "deleted" });
    expect(await rows(fixture.control)).toEqual([
      expect.objectContaining({
        store_ref: "apple-active",
        state: "active",
        close_requested_at: null,
      }),
      expect.objectContaining({
        store_ref: "play-active",
        close_requested_at: 5000,
        checked_at: 0,
      }),
      expect.objectContaining({
        store_ref: "play-grace",
        close_requested_at: 5000,
        checked_at: 0,
      }),
      // Lapsed is not over for good: an account hold or a pause can resume and charge again.
      expect.objectContaining({
        store_ref: "play-lapsed",
        state: "lapsed",
        close_requested_at: 5000,
        checked_at: 0,
      }),
      expect.objectContaining({
        store_ref: "play-refunded",
        state: "refunded",
        close_requested_at: null,
      }),
      expect.objectContaining({
        store_ref: "play-revoked",
        state: "revoked",
        close_requested_at: null,
      }),
      expect.objectContaining({
        store_ref: "play-theirs",
        close_requested_at: null,
      }),
    ]);
    // A repeated deletion changes nothing: the marks keep their time.
    clock.advance(DAY_MS);
    expect(
      await deleteAccount(fixture.control, leaving, clock.now(), SIGNAL),
    ).toEqual({ kind: "existing" });
    expect(
      (await rows(fixture.control)).filter(
        (row) => row.close_requested_at !== null,
      ),
    ).toEqual([
      expect.objectContaining({ store_ref: "play-active" }),
      expect.objectContaining({ store_ref: "play-grace" }),
      expect.objectContaining({ store_ref: "play-lapsed" }),
    ]);
    expect(
      (await rows(fixture.control)).every(
        (row) =>
          row.close_requested_at === null || row.close_requested_at === 5000,
      ),
    ).toBe(true);
  } finally {
    await fixture.cleanup();
  }
});

test("a mark is claimed once per interval, oldest first and within the batch, and is cleared only when the store was told", async () => {
  const fixture = await makeStoreFixture();
  try {
    const { clock, store } = fixture;
    const { leaving } = await seedSubscriptions(fixture);
    expect(await store.claimClosing(10, clock.now() - HOUR_MS, SIGNAL)).toEqual(
      [],
    );
    // The deletion comes hours after the subscriptions were last asked about.
    clock.set(3 * HOUR_MS);
    await deleteAccount(fixture.control, leaving, clock.now(), SIGNAL);

    // One at a time while the batch is small; the claim is the lease, so another replica finds the rest.
    clock.advance(10);
    const first = await store.claimClosing(1, clock.now() - HOUR_MS, SIGNAL);
    expect(first).toEqual([
      expect.objectContaining({
        store: "google_play",
        tenantId: leaving,
        productId: "space",
        state: "active",
      }),
    ]);
    const second = await store.claimClosing(10, clock.now() - HOUR_MS, SIGNAL);
    expect(second).toHaveLength(2);
    expect(second.map((one) => one.id)).not.toContain(first[0]!.id);
    expect(await store.claimClosing(10, clock.now() - HOUR_MS, SIGNAL)).toEqual(
      [],
    );

    // The store was told about two of the three: the other comes back after the interval.
    expect(await store.markClosed(first[0]!.id, SIGNAL)).toBe(true);
    expect(await store.markClosed(first[0]!.id, SIGNAL)).toBe(false);
    expect(await store.markClosed(second[0]!.id, SIGNAL)).toBe(true);
    clock.advance(HOUR_MS + 1);
    const again = await store.claimClosing(10, clock.now() - HOUR_MS, SIGNAL);
    expect(again.map((one) => one.id)).toEqual([second[1]!.id]);
    expect(await store.markClosed(second[1]!.id, SIGNAL)).toBe(true);
    clock.advance(HOUR_MS + 1);
    expect(await store.claimClosing(10, clock.now() - HOUR_MS, SIGNAL)).toEqual(
      [],
    );

    // Closed ones no longer read as paying, so a later notice for the deleted account records nothing.
    expect(
      (await rows(fixture.control)).filter(
        (row) =>
          row.store_ref.startsWith("play-a") ||
          ["play-grace", "play-lapsed"].includes(row.store_ref),
      ),
    ).toEqual([
      expect.objectContaining({ state: "lapsed", close_requested_at: null }),
      expect.objectContaining({ state: "lapsed", close_requested_at: null }),
      expect.objectContaining({ state: "lapsed", close_requested_at: null }),
    ]);
    const late = await store.apply(
      play(leaving, "play-active", { eventAt: clock.now() }),
      { eventId: "late", groupId: null },
      SIGNAL,
    );
    // The notice says it pays; the deleted account's row stays as the close left it.
    expect(late.subscription).toMatchObject({ state: "lapsed" });
    expect(
      (await rows(fixture.control)).find(
        (row) => row.store_ref === "play-active",
      ),
    ).toMatchObject({ state: "lapsed" });
  } finally {
    await fixture.cleanup();
  }
});
