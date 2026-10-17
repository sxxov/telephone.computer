import { expect, test } from "bun:test";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import { playNotification, playSubscription } from "../../support/store-play";

// Plans and slots through Google Play, end to end (BP-01, C134): each slot is one Play subscription whose base plans
// are the plans. A replacement (an upgrade now, a downgrade at renewal) is a new purchase token that names the one
// it replaces, and the Space the old token funded carries over. The API's clock starts at 1000 ms.
const START = 1000;
const PERIOD = 30 * DAY_MS;
const EXPIRED = "SUBSCRIPTION_STATE_EXPIRED";

test("each base plan buys its plan in its slot, and a replacement token moves the Space to its plan, at once for an upgrade and with the renewal for a downgrade", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, api, userIds } = fixture;
    const owner = userIds[0]!;
    let now = START;
    const advance = async (ms: number) => {
      now += ms;
      await api.advanceAndWait(ms);
    };
    const terms = (groupId: string) =>
      api.control.db
        .selectFrom("entitlements")
        .select(["plan", "seats", "monthly_messages", "period_end", "source"])
        .where("group_id", "=", groupId)
        .executeTakeFirstOrThrow();
    const buy = (token: string, product: string, basePlan: string) => {
      stores.play.set(
        token,
        playSubscription(owner, {
          productId: product,
          basePlan,
          expiryTime: now + PERIOD,
        }),
      );
      return fixture.submit(0, { store: "google_play", purchaseToken: token });
    };

    // Personal in slot 1 and Company in slot 2: two subscriptions, two Spaces.
    expect((await buy("token-1", "space1", "personal")).result).toMatchObject({
      kind: "verified",
      subscription: { plan: "personal", slot: 1 },
    });
    expect((await buy("token-2", "space2", "company")).result).toMatchObject({
      kind: "verified",
      subscription: { plan: "company", slot: 2 },
    });
    const first = await fixture.createSpace(0, "First");
    const firstId = "groupId" in first.result ? first.result.groupId : "";
    expect((await terms(firstId)).plan).toBe("personal");
    // Spaces take the oldest grant first, so the second Space is the Company one.
    const second = await fixture.createSpace(0, "Second");
    const secondId = "groupId" in second.result ? second.result.groupId : "";
    expect(await terms(secondId)).toEqual({
      plan: "company",
      seats: 100,
      monthly_messages: 5_000_000,
      period_end: START + PERIOD,
      source: "store",
    });

    // Upgrade slot 1 to Team now: the replacement token names the one it replaces, which Play then reports expired.
    await advance(10 * DAY_MS);
    stores.play.set(
      "token-1",
      playSubscription(owner, { state: EXPIRED, expiryTime: now }),
    );
    stores.play.set(
      "token-1b",
      playSubscription(owner, {
        productId: "space1",
        basePlan: "team",
        linked: "token-1",
        expiryTime: now + PERIOD,
      }),
    );
    const replaced = await fixture.submit(0, {
      store: "google_play",
      purchaseToken: "token-1b",
    });
    expect(replaced.result).toMatchObject({
      kind: "verified",
      subscription: { plan: "team", slot: 1, groupId: firstId },
    });
    expect(await terms(firstId)).toMatchObject({
      plan: "team",
      seats: 10,
      period_end: now + PERIOD,
    });
    // The old token's own notification ends that subscription, and the Space stays active on its new plan.
    const oldEnded = await fixture.playWebhook(
      playNotification("token-1", { type: 13 }),
      "m-old-expired",
    );
    expect(await oldEnded.json()).toEqual({ kind: "processed" });
    expect(await terms(firstId)).toMatchObject({ plan: "team" });
    expect((await fixture.spaces(0)).map((one) => one.status)).toEqual([
      "active",
      "active",
    ]);

    // Downgrade slot 2 to Team at renewal: until Play issues the new token the old one, and the plan, stand.
    await advance(5 * DAY_MS);
    await fixture.playWebhook(
      playNotification("token-2", { type: 8 }),
      "m-downgrade-scheduled",
    );
    expect(await terms(secondId)).toMatchObject({
      plan: "company",
      seats: 100,
    });
    await advance(START + PERIOD - now);
    stores.play.set(
      "token-2",
      playSubscription(owner, {
        productId: "space2",
        basePlan: "company",
        state: EXPIRED,
        expiryTime: now,
      }),
    );
    stores.play.set(
      "token-2b",
      playSubscription(owner, {
        productId: "space2",
        basePlan: "team",
        linked: "token-2",
        expiryTime: now + PERIOD,
      }),
    );
    const renewed = await fixture.playWebhook(
      playNotification("token-2b", { type: 4 }),
      "m-renewed",
    );
    expect(await renewed.json()).toEqual({ kind: "processed" });
    expect(await terms(secondId)).toEqual({
      plan: "team",
      seats: 10,
      monthly_messages: 1_000_000,
      period_end: now + PERIOD,
      source: "store",
    });
    expect((await fixture.spaces(0)).map((one) => one.status)).toEqual([
      "active",
      "active",
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a Play purchase for a base plan, a slot or a product the owner has not mapped is refused", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, userIds } = fixture;
    const owner = userIds[0]!;
    const cases: [string, Parameters<typeof playSubscription>[1]][] = [
      ["unknown-base-plan", { basePlan: "enterprise" }],
      ["unmapped-slot", { productId: "space3" }],
      ["old-flat-product", { productId: "space" }],
      ["no-base-plan", { basePlan: null }],
    ];
    for (const [token, options] of cases) {
      stores.play.set(token, playSubscription(owner, options));
      expect([
        token,
        await fixture.submit(0, {
          store: "google_play",
          purchaseToken: token,
        }),
      ]).toEqual([
        token,
        {
          status: 422,
          result: { kind: "refused", reason: "unknown_product" },
        },
      ]);
    }
    expect(await fixture.subscriptions(0)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});
