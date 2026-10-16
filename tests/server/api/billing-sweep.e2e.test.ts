import { expect, test } from "bun:test";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import { appleTransaction } from "../../support/store-apple";
import { playSubscription } from "../../support/store-play";

// The billing sweep end to end (P3-19, C38, C49): with no notification at all, a subscription whose paid period
// ended is asked about at the store, so a renewal is kept and a lapse pauses the Space; a store that cannot
// answer is believed for a day; and a Space paused for 30 days is expired. The API's clock starts at 1000 ms
// and moves only when the test advances it; each advance runs the sweep once.
const START = 1000;
const PERIOD = 30 * DAY_MS;
const HOUR_MS = 60 * 60 * 1000;

test("the sweep keeps a renewed subscription, lapses an ended one, waits out a store outage, and expires a Space after 30 days", async () => {
  const fixture = await spawnBillingApi({ users: 3 });
  try {
    const { stores, userIds, api } = fixture;
    const [renewing, ending, silent] = userIds as [string, string, string];
    let now = START;
    let reconciled = 0;
    // One advance moves the clock and runs the sweep; `due` subscriptions are each reconciled and logged.
    const advance = async (ms: number, due: number) => {
      now += ms;
      await api.advanceAndWait(ms);
      reconciled += due;
      if (due > 0) await api.waitForLog("billing.reconciled", reconciled);
    };
    const apple = (userId: string, expires: number, signedDate: number) =>
      appleTransaction(userId, {
        originalTransactionId: "original-R",
        signedDate,
        purchaseDate: START,
        expiresDate: expires,
      });
    stores.apple.set("original-R", {
      environment: "production",
      status: 1,
      transaction: apple(renewing, START + PERIOD, START),
    });
    stores.play.set(
      "token-E",
      playSubscription(ending, { expiryTime: START + PERIOD }),
    );
    stores.play.set(
      "token-S",
      playSubscription(silent, { expiryTime: START + PERIOD }),
    );
    const buy = async (
      index: number,
      purchase: r<Parameters<typeof fixture.submit>[1]>,
    ) => {
      expect((await fixture.submit(index, purchase)).status).toBe(200);
      const created = await fixture.createSpace(index, `Space ${index}`);
      expect(created.status).toBe(201);
      return "groupId" in created.result ? created.result.groupId : "";
    };
    const renewingGroup = await buy(
      0,
      fixture.appleProof(apple(renewing, START + PERIOD, START)),
    );
    const endingGroup = await buy(1, {
      store: "google_play",
      purchaseToken: "token-E",
    });
    const silentGroup = await buy(2, {
      store: "google_play",
      purchaseToken: "token-S",
    });
    const statusOf = async (index: number, groupId: string) =>
      (await fixture.spaces(index)).find((space) => space.groupId === groupId)
        ?.status;

    // Nothing is due while the paid periods run.
    await advance(PERIOD - DAY_MS, 0);
    expect(await statusOf(1, endingGroup)).toBe("active");

    // The periods ended with no notification. Apple says the first renewed; Play says the second expired, but
    // Play cannot answer yet, so both Play subscriptions are believed: their periods ended only two hours ago.
    stores.apple.set("original-R", {
      environment: "production",
      status: 1,
      transaction: apple(renewing, START + 2 * PERIOD, START + PERIOD),
    });
    stores.play.set(
      "token-E",
      playSubscription(ending, {
        state: "SUBSCRIPTION_STATE_EXPIRED",
        expiryTime: START + PERIOD,
      }),
    );
    stores.play.set(
      "token-S",
      playSubscription(silent, { expiryTime: START + 2 * PERIOD }),
    );
    stores.outage.play = 503;
    await advance(DAY_MS + 2 * HOUR_MS, 3);
    expect(await statusOf(0, renewingGroup)).toBe("active");
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      state: "active",
      accessUntil: START + 2 * PERIOD,
    });
    expect(await statusOf(1, endingGroup)).toBe("active");
    expect(await statusOf(2, silentGroup)).toBe("active");

    // Play answers again (the sweep asks again after an hour): the expired one lapses and its Space pauses for
    // 30 days from the end of its paid period; the other renewed.
    stores.outage.play = 0;
    await advance(2 * HOUR_MS, 2);
    expect(await statusOf(1, endingGroup)).toBe("paused");
    expect((await fixture.subscriptions(1))[0]).toMatchObject({
      state: "lapsed",
    });
    expect(await statusOf(2, silentGroup)).toBe("active");
    const paused = await api.control.db
      .selectFrom("groups")
      .select("recovery_until")
      .where("id", "=", endingGroup)
      .executeTakeFirstOrThrow();
    expect(paused.recovery_until).toBe(START + 2 * PERIOD);

    // Both stores are down past a day beyond the next period's end, so the period decides: those Spaces pause. The
    // first Space's 30 days ended meanwhile, so it is expired, with the owner's data left alone.
    stores.outage.play = 503;
    stores.outage.apple = 503;
    await advance(PERIOD + 2 * DAY_MS, 2);
    expect(await statusOf(0, renewingGroup)).toBe("paused");
    expect(await statusOf(2, silentGroup)).toBe("paused");
    await api.waitForLog("billing.spaces_expired", 1);
    const gone = await api.control.db
      .selectFrom("groups")
      .select(["status", "deleted_at", "recovery_until"])
      .where("id", "=", endingGroup)
      .executeTakeFirstOrThrow();
    expect(gone).toMatchObject({ status: "expired", recovery_until: null });
    expect(gone.deleted_at).not.toBeNull();
    expect(
      (await fixture.spaces(1)).map((space) => space.groupId),
    ).not.toContain(endingGroup);

    // The others follow when their 30 days end.
    stores.outage.play = 0;
    stores.outage.apple = 0;
    await advance(PERIOD, 0);
    await api.waitForLog("billing.spaces_expired", 2);
    expect(await fixture.spaces(0)).toEqual([]);
    expect(await fixture.spaces(2)).toEqual([]);
    // A subscription that still pays funds a new Space: the expired one funds nothing.
    stores.play.set(
      "token-S",
      playSubscription(silent, { expiryTime: now + PERIOD }),
    );
    const renewed = await fixture.submit(2, {
      store: "google_play",
      purchaseToken: "token-S",
    });
    expect(renewed.result).toMatchObject({
      kind: "verified",
      subscription: { groupId: null, spaceAvailable: true },
    });
  } finally {
    await fixture.cleanup();
  }
});
