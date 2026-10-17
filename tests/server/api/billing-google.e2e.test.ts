import { RestorePurchasesResult } from "@common/contracts/http/billing";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import { playNotification, playSubscription } from "../../support/store-play";

// Google Play billing end to end (P3-19, C129): the API runs as its own process with Play configured, a fake Play
// Developer API answers for it, and Pub/Sub pushes carry a token the fake Google signed. The API's clock starts at
// 1000 ms and moves only when the test advances it.
const START = 1000;
const PERIOD = 30 * DAY_MS;

test("a Play purchase funds a Space, and a notification lapses it, a new purchase restores it, and a voided purchase pauses it again", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, userIds, api } = fixture;
    const [owner, other] = userIds as [string, string];
    let now = START;
    const advance = async (ms: number) => {
      now += ms;
      await api.advanceAndWait(ms);
    };

    stores.play.set(
      "token-1",
      playSubscription(owner, { expiryTime: START + PERIOD }),
    );
    const bought = await fixture.submit(0, {
      store: "google_play",
      purchaseToken: "token-1",
    });
    expect(bought).toMatchObject({
      status: 200,
      result: {
        kind: "verified",
        subscription: {
          store: "google_play",
          productId: "space1",
          plan: "personal",
          slot: 1,
          state: "active",
          spaceAvailable: true,
        },
      },
    });
    // Someone else's account cannot use a purchase made for the owner.
    expect(
      await fixture.submit(1, {
        store: "google_play",
        purchaseToken: "token-1",
      }),
    ).toMatchObject({
      status: 422,
      result: { kind: "refused", reason: "wrong_account" },
    });
    const created = await fixture.createSpace(0);
    expect(created.status).toBe(201);
    const groupId = "groupId" in created.result ? created.result.groupId : "";

    // A push that is not Google's is refused before anything is read.
    const forged = await fixture.playWebhook(
      playNotification("token-1", { type: 13 }),
      "m-forged",
      "Bearer garbage",
    );
    expect([forged.status, await forged.json()]).toEqual([
      401,
      { kind: "unauthenticated" },
    ]);
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "active",
    });

    // The subscription expired: Play says so, the notification arrives, and the Space is paused. Pub/Sub delivers at least once.
    await advance(PERIOD + DAY_MS);
    stores.play.set(
      "token-1",
      playSubscription(owner, {
        state: "SUBSCRIPTION_STATE_EXPIRED",
        expiryTime: START + PERIOD,
      }),
    );
    const expired = await fixture.playWebhook(
      playNotification("token-1", { type: 13 }),
      "m-expired",
    );
    expect([expired.status, await expired.json()]).toEqual([
      200,
      { kind: "processed" },
    ]);
    const again = await fixture.playWebhook(
      playNotification("token-1", { type: 13 }),
      "m-expired",
    );
    expect([again.status, await again.json()]).toEqual([
      200,
      { kind: "duplicate" },
    ]);
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      state: "lapsed",
      spaceAvailable: false,
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "paused",
    });

    // Within the 30 days the owner buys again, for that Space: a new purchase token, so a new subscription.
    await advance(5 * DAY_MS);
    stores.play.set(
      "token-2",
      playSubscription(owner, {
        basePlan: "team",
        expiryTime: now + PERIOD,
      }),
    );
    const stranger = await fixture.submit(
      1,
      { store: "google_play", purchaseToken: "token-2" },
      groupId,
    );
    expect(stranger.status).toBe(422);
    const resubscribed = await fixture.submit(
      0,
      { store: "google_play", purchaseToken: "token-2" },
      groupId,
    );
    expect(resubscribed).toMatchObject({
      status: 200,
      result: {
        kind: "verified",
        subscription: {
          productId: "space1",
          plan: "team",
          groupId,
          spaceAvailable: false,
        },
      },
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "active",
    });
    // A group the caller does not own is not billable by them.
    stores.play.set(
      "token-3",
      playSubscription(other, { expiryTime: now + PERIOD }),
    );
    expect(
      await fixture.submit(
        1,
        { store: "google_play", purchaseToken: "token-3" },
        groupId,
      ),
    ).toEqual({
      status: 409,
      result: { kind: "group_not_billable" },
    });

    // Play voids the purchase (a refund): access ends at once, and the Space pauses.
    const voided = await fixture.playWebhook(
      playNotification("token-2", { voided: { productType: 1 } }),
      "m-voided",
    );
    expect([voided.status, await voided.json()]).toEqual([
      200,
      { kind: "processed" },
    ]);
    const items = await fixture.subscriptions(0);
    expect(items.find((item) => item.plan === "team")).toMatchObject({
      state: "refunded",
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "paused",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("restore verifies what the store still holds and counts the rest", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, userIds } = fixture;
    const owner = userIds[0]!;
    stores.play.set(
      "held",
      playSubscription(owner, { expiryTime: START + PERIOD }),
    );
    stores.play.set(
      "waiting",
      playSubscription(owner, { state: "SUBSCRIPTION_STATE_PENDING" }),
    );
    stores.play.set("not-mine", playSubscription("someone-else"));
    const response = await fixture.sessions[0]!("/v2/billing/restore", {
      purchases: [
        { store: "google_play", purchaseToken: "held" },
        { store: "google_play", purchaseToken: "waiting" },
        { store: "google_play", purchaseToken: "not-mine" },
        { store: "google_play", purchaseToken: "unknown" },
      ],
    });
    const result = parseResponse(RestorePurchasesResult, await response.json());
    expect(response.status).toBe(200);
    expect(result instanceof type.errors).toBe(false);
    // One answer for each purchase sent, in the order sent, so the app finishes each transaction on its own answer.
    expect(result).toMatchObject({
      kind: "restored",
      results: [
        {
          kind: "verified",
          subscription: { state: "active", spaceAvailable: true },
        },
        { kind: "pending" },
        { kind: "refused", reason: "wrong_account" },
        { kind: "refused", reason: "invalid_proof" },
      ],
    });
    // Restoring again changes nothing: still one subscription, one Space available.
    await fixture.sessions[0]!("/v2/billing/restore", {
      purchases: [{ store: "google_play", purchaseToken: "held" }],
    });
    expect(await fixture.subscriptions(0)).toHaveLength(1);
    expect((await fixture.createSpace(0)).status).toBe(201);
    expect((await fixture.createSpace(0, "Another")).status).toBe(403);
    const empty = await fixture.sessions[0]!("/v2/billing/restore", {
      purchases: [],
    });
    expect(empty.status).toBe(400);
  } finally {
    await fixture.cleanup();
  }
});
