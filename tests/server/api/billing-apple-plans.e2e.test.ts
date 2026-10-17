import { expect, test } from "bun:test";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import {
  appleNotification,
  appleTransaction,
  signAppleJws,
} from "../../support/store-apple";

// Plans and slots through the App Store, end to end (BP-01, C134): each product is a plan in a slot, a second Space
// takes another slot, an upgrade lands at once and a downgrade only with the renewal's transaction. The API's clock
// starts at 1000 ms and moves only when the test advances it.
const START = 1000;
const PERIOD = 30 * DAY_MS;

function transaction(
  userId: string,
  chain: string,
  product: string,
  at: number,
) {
  return appleTransaction(userId, {
    originalTransactionId: chain,
    transactionId: `tx-${chain}-${at}`,
    productId: product,
    signedDate: at,
    purchaseDate: at,
    expiresDate: at + PERIOD,
  });
}

test("each product buys its plan in its slot, a second Space takes the next slot, and an upgrade and a downgrade change the Space's plan", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, api, userIds } = fixture;
    const owner = userIds[0]!;
    let now = START;
    // The API's clock is a test clock too: it moves with the test's, so Apple's signed dates are never ahead of it.
    const advance = async (ms: number) => {
      now += ms;
      await api.advanceAndWait(ms);
    };
    const terms = async (groupId: string) =>
      api.control.db
        .selectFrom("entitlements")
        .select(["plan", "seats", "monthly_messages", "period_start", "source"])
        .where("group_id", "=", groupId)
        .executeTakeFirstOrThrow();
    const buy = async (chain: string, product: string) => {
      const paid = transaction(owner, chain, product, now);
      stores.apple.set(chain, {
        environment: "production",
        status: 1,
        transaction: paid,
      });
      return fixture.submit(0, fixture.appleProof(paid));
    };
    const notify = (
      type: string,
      uuid: string,
      chain: string,
      product: string,
      subtype?: string,
      renewing?: r<{ product: string; autoRenewStatus: number }>,
    ) =>
      fixture.appStoreWebhook(
        appleNotification({
          type,
          uuid,
          signedDate: now,
          status: 1,
          ...(subtype === undefined ? {} : { subtype }),
          ...(renewing === undefined
            ? {}
            : {
                renewal: {
                  autoRenewProductId: renewing.product,
                  autoRenewStatus: renewing.autoRenewStatus,
                },
              }),
          transaction: transaction(owner, chain, product, now),
        }),
      );
    const pending = async (slot: number) =>
      (await fixture.subscriptions(0)).find((one) => one.slot === slot)
        ?.pendingPlan;

    // Personal in slot 1 makes a Space of one seat.
    expect((await buy("chain-1", "space1.personal")).result).toMatchObject({
      kind: "verified",
      subscription: { plan: "personal", slot: 1, spaceAvailable: true },
    });
    const first = await fixture.createSpace(0, "First");
    const firstId = "groupId" in first.result ? first.result.groupId : "";
    expect(await terms(firstId)).toEqual({
      plan: "personal",
      seats: 1,
      monthly_messages: 50_000,
      period_start: START,
      source: "store",
    });

    // Company in slot 2 makes a second Space beside it: the slots are separate subscriptions.
    expect((await buy("chain-2", "space2.company")).result).toMatchObject({
      kind: "verified",
      subscription: { plan: "company", slot: 2 },
    });
    const second = await fixture.createSpace(0, "Second");
    const secondId = "groupId" in second.result ? second.result.groupId : "";
    expect(await terms(secondId)).toMatchObject({
      plan: "company",
      seats: 100,
      monthly_messages: 5_000_000,
    });
    expect(
      (await fixture.subscriptions(0)).map(({ plan, slot, groupId }) => ({
        plan,
        slot,
        groupId,
      })),
    ).toEqual([
      { plan: "company", slot: 2, groupId: secondId },
      { plan: "personal", slot: 1, groupId: firstId },
    ]);

    // The upgrade of slot 1 to Team is immediate: Apple's new transaction starts a new period.
    await advance(10 * DAY_MS);
    const upgrade = await notify(
      "DID_CHANGE_RENEWAL_PREF",
      "uuid-up",
      "chain-1",
      "space1.team",
      "UPGRADE",
    );
    expect(await upgrade.json()).toEqual({ kind: "processed" });
    expect(await terms(firstId)).toEqual({
      plan: "team",
      seats: 10,
      monthly_messages: 1_000_000,
      period_start: now,
      source: "store",
    });
    expect((await fixture.spaces(0)).map((one) => one.status)).toEqual([
      "active",
      "active",
    ]);

    // A downgrade of slot 2 to Team is only scheduled: the transaction is still Company's until the renewal.
    await advance(DAY_MS);
    await notify(
      "DID_CHANGE_RENEWAL_PREF",
      "uuid-down",
      "chain-2",
      "space2.company",
      "DOWNGRADE",
      { product: "space2.team", autoRenewStatus: 1 },
    );
    expect(await terms(secondId)).toMatchObject({
      plan: "company",
      seats: 100,
    });
    // Until the renewal the subscription says which plan takes over, and the other slot says none.
    expect(await pending(2)).toBe("team");
    expect(await pending(1)).toBeNull();
    // Turning auto-renew off, or choosing the plan it already is, leaves nothing pending; another slot's product never counts.
    await notify(
      "DID_CHANGE_RENEWAL_STATUS",
      "uuid-off",
      "chain-2",
      "space2.company",
      "AUTO_RENEW_DISABLED",
      { product: "space2.team", autoRenewStatus: 0 },
    );
    expect(await pending(2)).toBeNull();
    await notify(
      "DID_CHANGE_RENEWAL_PREF",
      "uuid-other-slot",
      "chain-2",
      "space2.company",
      "DOWNGRADE",
      { product: "space1.personal", autoRenewStatus: 1 },
    );
    expect(await pending(2)).toBeNull();
    await advance(1);
    await notify(
      "DID_CHANGE_RENEWAL_PREF",
      "uuid-down-again",
      "chain-2",
      "space2.company",
      "DOWNGRADE",
      { product: "space2.team", autoRenewStatus: 1 },
    );
    expect(await pending(2)).toBe("team");
    await advance(START + PERIOD - now);
    await notify(
      "DID_RENEW",
      "uuid-renew",
      "chain-2",
      "space2.team",
      undefined,
      {
        product: "space2.team",
        autoRenewStatus: 1,
      },
    );
    expect(await pending(2)).toBeNull();
    expect(await terms(secondId)).toEqual({
      plan: "team",
      seats: 10,
      monthly_messages: 1_000_000,
      period_start: now,
      source: "store",
    });
    expect(
      (await fixture.subscriptions(0)).find((one) => one.slot === 2),
    ).toMatchObject({ plan: "team", spaceAvailable: false });
  } finally {
    await fixture.cleanup();
  }
});

test("a product the owner has not mapped is refused, whether its slot, its plan or its store is unknown", async () => {
  const fixture = await spawnBillingApi();
  try {
    const owner = fixture.userIds[0]!;
    for (const product of [
      "space3.personal",
      "space1.enterprise",
      "space.monthly",
      "space1",
    ]) {
      const refused = await fixture.submit(0, {
        store: "app_store",
        signedTransaction: signAppleJws({
          ...transaction(owner, "chain-x", product, START),
        }),
      });
      expect([product, refused]).toEqual([
        product,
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
