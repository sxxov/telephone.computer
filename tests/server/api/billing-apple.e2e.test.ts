import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { expect, test } from "bun:test";
import { entriesOf, headOf } from "../../support/change-feed";
import { DAY_MS, spawnBillingApi } from "../../support/billing-api";
import {
  appleNotification,
  appleTransaction,
  signAppleJws,
} from "../../support/store-apple";

// App Store billing end to end (P3-19, C129): the API runs as its own process with the App Store configured, a
// fake App Store Server API answers for it, and the test signs purchases and notifications with the test chain.
// The API's clock starts at 1000 ms and moves only when the test advances it.
const START = 1000;
const PERIOD = 30 * DAY_MS;

function transaction(userId: string, now: number, expires: number) {
  return appleTransaction(userId, {
    originalTransactionId: "original-A",
    transactionId: `tx-${now}`,
    signedDate: now,
    purchaseDate: now,
    expiresDate: expires,
  });
}

test("a purchase makes a Space available, and renewal, grace, lapse, recovery and refund move the Space through its states", async () => {
  const fixture = await spawnBillingApi();
  try {
    const { stores, userIds, api } = fixture;
    const [owner] = userIds as [string, string];
    let now = START;
    const advance = async (ms: number) => {
      now += ms;
      await api.advanceAndWait(ms);
    };
    const script = (
      status: number,
      expires: number,
      extra: Record<string, unknown> = {},
      renewal?: r<Record<string, unknown>>,
    ) =>
      stores.apple.set("original-A", {
        environment: "production",
        status,
        transaction: { ...transaction(owner, now, expires), ...extra },
        ...(renewal === undefined
          ? {}
          : { renewal: { signedDate: now, ...renewal } }),
      });
    const notify = (
      type: string,
      uuid: string,
      options: r<{
        status?: number;
        expires: number;
        subtype?: string;
        extra?: Record<string, unknown>;
        renewal?: Record<string, unknown>;
      }>,
    ) =>
      fixture.appStoreWebhook(
        appleNotification({
          type,
          uuid,
          signedDate: now,
          transaction: {
            ...transaction(owner, now, options.expires),
            ...options.extra,
          },
          ...(options.subtype === undefined
            ? {}
            : { subtype: options.subtype }),
          ...(options.status === undefined ? {} : { status: options.status }),
          ...(options.renewal === undefined
            ? {}
            : { renewal: options.renewal }),
        }),
      );

    // Purchase: verified against Apple, and a Space is available, but not yet created.
    script(1, START + PERIOD);
    const bought = await fixture.submit(
      0,
      fixture.appleProof(transaction(owner, START, START + PERIOD)),
    );
    expect(bought.status).toBe(200);
    expect(bought.result).toMatchObject({
      kind: "verified",
      subscription: {
        store: "app_store",
        productId: "space1.personal",
        plan: "personal",
        slot: 1,
        state: "active",
        accessUntil: START + PERIOD,
        groupId: null,
        spaceAvailable: true,
      },
    });
    // Another account cannot claim it, and sending it again changes nothing.
    const stolen = await fixture.submit(
      1,
      fixture.appleProof(transaction(owner, START, START + PERIOD)),
    );
    expect(stolen).toMatchObject({
      status: 422,
      result: { kind: "refused", reason: "wrong_account" },
    });
    const again = await fixture.submit(
      0,
      fixture.appleProof(transaction(owner, START, START + PERIOD)),
    );
    expect(again.result).toMatchObject({
      kind: "verified",
      subscription: { spaceAvailable: true },
    });
    expect(await fixture.subscriptions(0)).toHaveLength(1);
    expect(await fixture.subscriptions(1)).toHaveLength(0);

    // Creating the Space consumes what the purchase made available.
    const created = await fixture.createSpace(0);
    expect(created).toMatchObject({
      status: 201,
      result: { kind: "created", status: "active" },
    });
    const groupId = "groupId" in created.result ? created.result.groupId : "";
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      groupId,
      spaceAvailable: false,
    });
    expect((await fixture.createSpace(0, "Second")).status).toBe(403);

    // Renewal moves the paid period on; the same notification again is recognised.
    await advance(29 * DAY_MS);
    script(1, START + 2 * PERIOD);
    const renewed = await notify("DID_RENEW", "uuid-renew", {
      status: 1,
      expires: START + 2 * PERIOD,
    });
    expect([renewed.status, await renewed.json()]).toEqual([
      200,
      { kind: "processed" },
    ]);
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      state: "active",
      accessUntil: START + 2 * PERIOD,
    });
    const duplicate = await notify("DID_RENEW", "uuid-renew", {
      status: 1,
      expires: START + 2 * PERIOD,
    });
    expect([duplicate.status, await duplicate.json()]).toEqual([
      200,
      { kind: "duplicate" },
    ]);
    // An older notification that arrives late changes nothing.
    now -= 1000;
    const late = await notify("DID_RENEW", "uuid-late", {
      status: 1,
      expires: START + PERIOD,
    });
    now += 1000;
    expect(late.status).toBe(200);
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      accessUntil: START + 2 * PERIOD,
    });

    // Grace: the payment failed, Apple keeps access for a while, and the Space stays active.
    await advance(31 * DAY_MS);
    const graceEnd = now + 16 * DAY_MS;
    script(4, START + 2 * PERIOD, {}, { gracePeriodExpiresDate: graceEnd });
    await notify("DID_FAIL_TO_RENEW", "uuid-grace", {
      subtype: "GRACE_PERIOD",
      expires: START + 2 * PERIOD,
      renewal: { gracePeriodExpiresDate: graceEnd },
    });
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      state: "grace",
      accessUntil: graceEnd,
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "active",
    });

    // Lapse: the grace period ended unpaid; the Space is paused, and its members' feeds say so.
    await advance(17 * DAY_MS);
    const feedBefore = await headOf(api.control, owner);
    script(2, START + 2 * PERIOD, {}, { gracePeriodExpiresDate: graceEnd });
    await notify("EXPIRED", "uuid-expired", {
      status: 2,
      expires: START + 2 * PERIOD,
      renewal: { gracePeriodExpiresDate: graceEnd },
    });
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      state: "lapsed",
      spaceAvailable: false,
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "paused",
    });
    const paused = await api.control.db
      .selectFrom("groups")
      .select(["recovery_until", "access_epoch"])
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    expect(paused.recovery_until).toBe(graceEnd + 30 * DAY_MS);
    expect(await headOf(api.control, owner)).toBeGreaterThan(feedBefore);
    expect(await entriesOf(api.control, owner, feedBefore)).toContainEqual({
      kind: "group_entitlement",
      groupId,
    });

    // Recovery within the 30 days: a renewal restores the Space.
    await advance(10 * DAY_MS);
    script(1, now + PERIOD);
    await notify("DID_RENEW", "uuid-recover", {
      status: 1,
      expires: now + PERIOD,
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "active",
    });
    const restored = await api.control.db
      .selectFrom("groups")
      .select(["recovery_until", "access_epoch"])
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow();
    expect(restored.recovery_until).toBeNull();
    expect(restored.access_epoch).toBeGreaterThan(paused.access_epoch);

    // Refund: access ends when Apple took the purchase back.
    await advance(DAY_MS);
    const refundAt = now - 1;
    const refund = await notify("REFUND", "uuid-refund", {
      expires: now + PERIOD,
      extra: { revocationDate: refundAt },
    });
    expect(refund.status).toBe(200);
    expect((await fixture.subscriptions(0))[0]).toMatchObject({
      state: "refunded",
      accessUntil: refundAt,
    });
    expect((await fixture.spaces(0))[0]).toMatchObject({
      groupId,
      status: "paused",
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a webhook that is forged, malformed or about nothing of ours is refused or ignored, and a purchase is checked against this app", async () => {
  const fixture = await spawnBillingApi();
  try {
    const owner = fixture.userIds[0]!;
    const good = appleNotification({
      type: "DID_RENEW",
      uuid: "uuid-1",
      signedDate: START,
      status: 1,
      transaction: transaction(owner, START, START + PERIOD),
    });
    const forged = await fixture.appStoreWebhook(
      appleNotification(
        {
          type: "REFUND",
          uuid: "uuid-forged",
          signedDate: START,
          transaction: transaction(owner, START, START + PERIOD),
        },
        { chain: "rogue" },
      ),
    );
    expect([forged.status, await forged.json()]).toEqual([
      401,
      { kind: "unauthenticated" },
    ]);
    const malformed = await fetch(`${fixture.api.origin}/webhooks/app-store`, {
      method: "POST",
      body: "not json",
      tls: { rejectUnauthorized: false },
    });
    expect(malformed.status).toBe(400);
    const foreign = await fixture.appStoreWebhook(
      appleNotification({
        type: "DID_RENEW",
        uuid: "uuid-foreign",
        signedDate: START,
        status: 1,
        transaction: {
          ...transaction(owner, START, START + PERIOD),
          bundleId: "com.example.other",
        },
      }),
    );
    expect([foreign.status, await foreign.json()]).toEqual([
      200,
      { kind: "ignored" },
    ]);
    // A notification creates the subscription when the payer's account exists, before the app asks.
    expect((await fixture.appStoreWebhook(good)).status).toBe(200);
    expect(await fixture.subscriptions(0)).toMatchObject([
      { state: "active", spaceAvailable: true },
    ]);

    const other = await fixture.submit(0, {
      store: "app_store",
      signedTransaction: signAppleJws({
        ...transaction(owner, START, START + PERIOD),
        productId: "other.product",
      }),
    });
    expect(other).toMatchObject({
      status: 422,
      result: { kind: "refused", reason: "unknown_product" },
    });
    // The billing routes need a session; only the stores' webhooks do without.
    for (const [path, method] of [
      ["/v2/billing/subscriptions", "GET"],
      ["/v2/billing/purchases", "POST"],
      ["/v2/billing/restore", "POST"],
    ] as const) {
      const anonymous = await fetch(`${fixture.api.origin}${path}`, {
        method,
        headers: { [APP_VERSION_HEADER]: "1.2.3" },
        tls: { rejectUnauthorized: false },
      });
      expect([path, anonymous.status]).toEqual([path, 401]);
    }
    const garbage = await fixture.sessions[0]!("/v2/billing/purchases", {
      purchase: { store: "app_store", signedTransaction: "not-a-jws" },
    });
    expect(garbage.status).toBe(400);
  } finally {
    await fixture.cleanup();
  }
});

test("a server with no store configured answers unavailable", async () => {
  const fixture = await spawnBillingApi({ stores: false });
  try {
    const owner = fixture.userIds[0]!;
    const result = await fixture.submit(
      0,
      fixture.appleProof(transaction(owner, START, START + PERIOD)),
    );
    expect(result).toEqual({ status: 409, result: { kind: "unavailable" } });
    const webhook = await fixture.appStoreWebhook("a.b.c");
    expect(webhook.status).toBe(503);
  } finally {
    await fixture.cleanup();
  }
});
