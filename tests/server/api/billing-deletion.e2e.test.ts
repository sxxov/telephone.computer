import { DeleteAccountResult } from "@common/contracts/http/account";
import { parseResponse } from "@common/contracts/parse-response";
import { expect, test } from "bun:test";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import { confirmationBody } from "../../support/fake-provider";
import { groupUser } from "../../support/groups-fixture";
import { appleTransaction } from "../../support/store-apple";
import { playSubscription } from "../../support/store-play";

// Deleting an account closes its Google Play subscription (P3-22): the deletion marks it in its own batch, the
// billing sweep tells Play to stop charging, a Play outage only delays that, and nobody else's subscription, and no
// App Store subscription, is touched. The API's clock starts at 1000 ms and moves only when the test advances it.
const START = 1000;
const PERIOD = 30 * DAY_MS;
const HOUR_MS = 60 * 60 * 1000;

test("deleting an account has Play stop charging for its subscription once Play answers, and touches no other subscription", async () => {
  const fixture = await spawnBillingApi({ users: 2 });
  try {
    const { stores, userIds, api, people } = fixture;
    const [leaving, staying] = userIds as [string, string];
    stores.play.set(
      "token-leaving",
      playSubscription(leaving, { expiryTime: START + PERIOD }),
    );
    stores.play.set(
      "token-staying",
      playSubscription(staying, { expiryTime: START + PERIOD }),
    );
    const apple = appleTransaction(leaving, {
      originalTransactionId: "original-leaving",
      signedDate: START,
      purchaseDate: START,
      expiresDate: START + PERIOD,
    });
    stores.apple.set("original-leaving", {
      environment: "production",
      status: 1,
      transaction: apple,
    });
    for (const [index, purchase] of [
      [0, { store: "google_play", purchaseToken: "token-leaving" }],
      [0, fixture.appleProof(apple)],
      [1, { store: "google_play", purchaseToken: "token-staying" }],
    ] as const)
      expect((await fixture.submit(index, purchase)).status).toBe(200);
    const created = await fixture.createSpace(0);
    expect(created.status).toBe(201);

    // The person deletes their account, confirming with their provider.
    const deleted = await fixture.sessions[0]!(
      "/v2/me",
      await confirmationBody(groupUser(people[0]!.email)),
      "DELETE",
    );
    expect(deleted.status).toBe(200);
    expect(parseResponse(DeleteAccountResult, await deleted.json())).toEqual({
      kind: "deleted",
    });
    const rows = () =>
      api.control.db
        .selectFrom("store_subscriptions")
        .select(["store_ref", "state", "close_requested_at"])
        .orderBy("store_ref")
        .execute();
    expect(await rows()).toEqual([
      {
        store_ref: "original-leaving",
        state: "active",
        close_requested_at: null,
      },
      {
        store_ref: "token-leaving",
        state: "active",
        close_requested_at: START,
      },
      { store_ref: "token-staying", state: "active", close_requested_at: null },
    ]);

    // Play cannot answer: the subscription keeps its mark and the sweep tries again after the interval.
    stores.outage.play = 503;
    await api.advanceAndWait(HOUR_MS + 1);
    await api.waitForLog("billing.close_failed", 1);
    expect(stores.playCancelled).toEqual([]);
    expect((await rows())[1]).toMatchObject({
      store_ref: "token-leaving",
      close_requested_at: START,
    });

    // Play answers: it is told to stop charging, once, and the mark is cleared.
    stores.outage.play = 0;
    await api.advanceAndWait(HOUR_MS + 1);
    await api.waitForLog("billing.closed", 1);
    expect(stores.playCancelled).toEqual(["token-leaving"]);
    expect(await rows()).toEqual([
      {
        store_ref: "original-leaving",
        state: "active",
        close_requested_at: null,
      },
      { store_ref: "token-leaving", state: "lapsed", close_requested_at: null },
      { store_ref: "token-staying", state: "active", close_requested_at: null },
    ]);
    await api.advanceAndWait(3 * HOUR_MS);
    expect(stores.playCancelled).toEqual(["token-leaving"]);
    // Asked twice in all: the failed try, and the one Play answered. Nothing was asked about anyone else's.
    expect(
      stores.requests.filter((one) => one.startsWith("play-cancel:")),
    ).toEqual(["play-cancel:token-leaving", "play-cancel:token-leaving"]);
  } finally {
    await fixture.cleanup();
  }
}, 60_000);
