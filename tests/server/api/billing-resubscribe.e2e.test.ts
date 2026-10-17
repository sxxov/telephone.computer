import { expect, test } from "bun:test";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import { appleTransaction } from "../../support/store-apple";
import { playSubscription } from "../../support/store-play";

// Resubscribing a paused Space (P3-22, C38, C49): the app sends the store's new purchase with the Space's id, so
// a Google Play replacement (a new purchase token) funds the paused Space instead of making a Space available, and
// Apple's renewal in the same chain restores it. The API's clock starts at 1000 ms and moves only when the test
// advances it; each advance runs the billing sweep once.
const START = 1000;
const PERIOD = 30 * DAY_MS;

test("a new Play purchase delivered with no Space, then sent for the paused one, funds it and leaves no spare Space", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, userIds, api } = fixture;
    const owner = userIds[0]!;
    stores.play.set(
      "token-1",
      playSubscription(owner, { expiryTime: START + PERIOD }),
    );
    expect(
      (
        await fixture.submit(0, {
          store: "google_play",
          purchaseToken: "token-1",
        })
      ).status,
    ).toBe(200);
    const created = await fixture.createSpace(0);
    const groupId = "groupId" in created.result ? created.result.groupId : "";
    expect(groupId).not.toBe("");

    // The sweep finds the subscription over: the Space is paused.
    stores.play.set(
      "token-1",
      playSubscription(owner, {
        state: "SUBSCRIPTION_STATE_EXPIRED",
        expiryTime: START + PERIOD,
      }),
    );
    await api.advanceAndWait(PERIOD + DAY_MS);
    await api.waitForLog("billing.reconciled", 1);
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "paused",
    });

    // The person buys again in Play, and the app first delivers what the store holds, as a restore does.
    const now = START + PERIOD + DAY_MS;
    stores.play.set(
      "token-2",
      playSubscription(owner, { expiryTime: now + PERIOD }),
    );
    const restored = await fixture.sessions[0]!("/v2/billing/restore", {
      purchases: [{ store: "google_play", purchaseToken: "token-2" }],
    });
    expect(await restored.json()).toMatchObject({
      results: [{ kind: "verified", subscription: { spaceAvailable: true } }],
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({ status: "paused" });

    // Resubscribe sends the same purchase for the paused Space.
    const resubscribed = await fixture.submit(
      0,
      { store: "google_play", purchaseToken: "token-2" },
      groupId,
    );
    expect(resubscribed).toMatchObject({
      status: 200,
      result: {
        kind: "verified",
        subscription: { groupId, spaceAvailable: false },
      },
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "active",
    });
    // Nothing is left over to create a second Space with.
    expect((await fixture.createSpace(0, "Another")).status).toBe(403);
    // Sending it again changes nothing.
    expect(
      (
        await fixture.submit(
          0,
          { store: "google_play", purchaseToken: "token-2" },
          groupId,
        )
      ).result,
    ).toMatchObject({ kind: "verified", subscription: { groupId } });
  } finally {
    await fixture.cleanup();
  }
});

test("an Apple renewal of the same chain, sent for the paused Space, restores that Space", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, userIds, api } = fixture;
    const owner = userIds[0]!;
    const transaction = (signedDate: number, expiresDate: number) =>
      appleTransaction(owner, {
        originalTransactionId: "original-R",
        signedDate,
        purchaseDate: START,
        expiresDate,
      });
    stores.apple.set("original-R", {
      environment: "production",
      status: 1,
      transaction: transaction(START, START + PERIOD),
    });
    const first = fixture.appleProof(transaction(START, START + PERIOD));
    expect((await fixture.submit(0, first)).status).toBe(200);
    const created = await fixture.createSpace(0);
    const groupId = "groupId" in created.result ? created.result.groupId : "";

    // Apple says the subscription expired, and the sweep pauses the Space.
    stores.apple.set("original-R", {
      environment: "production",
      status: 2,
      transaction: transaction(START + PERIOD, START + PERIOD),
    });
    await api.advanceAndWait(PERIOD + DAY_MS);
    await api.waitForLog("billing.reconciled", 1);
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "paused",
    });

    // The person resubscribes in the App Store: the renewal is in the same chain, and goes to the same Space.
    const now = START + PERIOD + DAY_MS;
    const renewed = transaction(now, now + PERIOD);
    stores.apple.set("original-R", {
      environment: "production",
      status: 1,
      transaction: renewed,
    });
    const resubscribed = await fixture.submit(
      0,
      fixture.appleProof(renewed),
      groupId,
    );
    expect(resubscribed).toMatchObject({
      status: 200,
      result: {
        kind: "verified",
        subscription: { state: "active", groupId, spaceAvailable: false },
      },
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "active",
    });
    expect(await fixture.subscriptions(0)).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});
