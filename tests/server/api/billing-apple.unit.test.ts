import {
  createAppleVerifier,
  type AppleSubscriptionStatus,
  type AppStoreServerApi,
} from "@server/api/billing/apple";
import { createAppleJwsVerifier } from "@server/api/billing/apple-chain";
import type { StoreCheck } from "@server/api/billing/types";
import { AppError } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { describe, expect, test } from "bun:test";
import {
  APPLE_FIXTURE_ROOT,
  appleNotification,
  appleTransaction,
  BUNDLE_ID,
  signAppleJws,
} from "../../support/store-apple";
import { testStoreProducts } from "../../support/store-products";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const USER = "0192f0aa-0000-7000-8000-000000000001";
const SIGNAL = new AbortController().signal;
const logger = createLogger({ service: "test", strict: true, sink: () => {} });

type ApiAnswer = AppleSubscriptionStatus | null | Error;
function makeVerifier(
  options: { sandbox?: boolean; api?: () => ApiAnswer } = {},
) {
  const api: AppStoreServerApi | undefined =
    options.api === undefined
      ? undefined
      : {
          subscriptionStatus: () => {
            const answer = options.api!();
            return answer instanceof Error
              ? Promise.reject(answer)
              : Promise.resolve(answer);
          },
        };
  return createAppleVerifier({
    config: {
      bundleId: BUNDLE_ID,
      products: testStoreProducts().appStore,
      allowSandbox: options.sandbox ?? true,
    },
    verifyJws: createAppleJwsVerifier({
      roots: [APPLE_FIXTURE_ROOT],
      now: () => NOW,
      skewMs: 60_000,
    }),
    api,
    clock: { now: () => NOW },
    logger,
  });
}
const tx = (overrides: Record<string, unknown> = {}) =>
  appleTransaction(USER, {
    signedDate: NOW - 1000,
    purchaseDate: NOW - 2000,
    expiresDate: NOW + 20 * DAY,
    ...overrides,
  });
const verified = (check: r<StoreCheck>) => {
  if (check.kind !== "verified") throw new Error(`Got ${check.kind}`);
  return check;
};

describe("a purchase the app sends", () => {
  test("is verified for the account the app set on it, whatever the case of its id", async () => {
    const apple = makeVerifier();
    const check = verified(
      await apple.verifyPurchase(
        signAppleJws(tx()),
        USER.toUpperCase(),
        SIGNAL,
      ),
    );
    expect(check.snapshot).toEqual({
      store: "app_store",
      storeRef: "original-1",
      tenantId: USER.toUpperCase(),
      productId: "space1.personal",
      plan: "personal",
      slot: 1,
      state: "active",
      accessUntil: NOW + 20 * DAY,
      // The period is the transaction's: from its purchase date to its expiry.
      periodStart: NOW - 2000,
      periodEnd: NOW + 20 * DAY,
      eventAt: NOW - 1000,
      replaces: null,
      pendingPlan: null,
    });
  });

  test.each([
    [
      "another account's token",
      { appAccountToken: "someone-else" },
      "wrong_account",
    ],
    [
      "a transaction with no account token",
      { appAccountToken: undefined },
      "wrong_account",
    ],
    ["another app", { bundleId: "com.example.other" }, "wrong_app"],
    ["another product", { productId: "other.product" }, "unknown_product"],
    ["a one-time purchase", { type: "Consumable" }, "unknown_product"],
    ["a local Xcode transaction", { environment: "Xcode" }, "invalid_proof"],
  ] as const)("refuses %s", async (_name, overrides, reason) => {
    const check = await makeVerifier().verifyPurchase(
      signAppleJws(tx(overrides)),
      USER,
      SIGNAL,
    );
    expect(check).toEqual({ kind: "refused", reason });
  });

  test("refuses a forged proof and a sandbox purchase the server does not accept", async () => {
    const apple = makeVerifier({ sandbox: false });
    expect(
      await apple.verifyPurchase(
        signAppleJws(tx(), { chain: "rogue" }),
        USER,
        SIGNAL,
      ),
    ).toEqual({ kind: "refused", reason: "invalid_proof" });
    expect(
      await apple.verifyPurchase(
        signAppleJws(tx({ environment: "Sandbox" })),
        USER,
        SIGNAL,
      ),
    ).toEqual({ kind: "refused", reason: "sandbox_refused" });
    expect(
      verified(
        await makeVerifier().verifyPurchase(
          signAppleJws(tx({ environment: "Sandbox" })),
          USER,
          SIGNAL,
        ),
      ).snapshot.state,
    ).toBe("active");
  });

  test("reads an ended period as lapsed and a revoked transaction as refunded, ended when it was taken back", async () => {
    const apple = makeVerifier();
    const lapsed = verified(
      await apple.verifyPurchase(
        signAppleJws(tx({ expiresDate: NOW - DAY })),
        USER,
        SIGNAL,
      ),
    );
    expect(lapsed.snapshot).toMatchObject({
      state: "lapsed",
      accessUntil: NOW - DAY,
    });
    const refunded = verified(
      await apple.verifyPurchase(
        signAppleJws(tx({ revocationDate: NOW - 500 })),
        USER,
        SIGNAL,
      ),
    );
    expect(refunded.snapshot).toMatchObject({
      state: "refunded",
      accessUntil: NOW - 500,
    });
  });
});

describe("with the App Store Server API", () => {
  const answer = (status: number, renewal?: r<Record<string, unknown>>) => ({
    signedTransactionInfo: signAppleJws(tx({ signedDate: NOW - 10 })),
    signedRenewalInfo:
      renewal === undefined
        ? null
        : signAppleJws({ signedDate: NOW - 10, ...renewal }),
    status,
  });

  test("Apple's answer wins over the transaction: a grace period Apple granted is carried", async () => {
    const apple = makeVerifier({
      api: () => answer(4, { gracePeriodExpiresDate: NOW + 5 * DAY }),
    });
    const check = verified(
      await apple.verifyPurchase(
        signAppleJws(tx({ expiresDate: NOW - DAY })),
        USER,
        SIGNAL,
      ),
    );
    expect(check.snapshot).toMatchObject({
      state: "grace",
      accessUntil: NOW + 20 * DAY,
      eventAt: NOW - 10,
    });
  });

  test("a refund Apple knows of is recorded", async () => {
    const apple = makeVerifier({
      api: () => ({
        signedTransactionInfo: signAppleJws(
          tx({ signedDate: NOW - 10, revocationDate: NOW - 20 }),
        ),
        signedRenewalInfo: null,
        status: 5,
      }),
    });
    const check = verified(
      await apple.verifyPurchase(signAppleJws(tx()), USER, SIGNAL),
    );
    expect(check.snapshot).toMatchObject({
      state: "refunded",
      accessUntil: NOW - 20,
    });
  });

  test("Apple being unreachable falls back to the signed transaction; other failures are thrown", async () => {
    const down = makeVerifier({
      api: () => new AppError("app_store_unreachable", {}),
    });
    expect(
      verified(await down.verifyPurchase(signAppleJws(tx()), USER, SIGNAL))
        .snapshot.state,
    ).toBe("active");
    const broken = makeVerifier({
      api: () => new AppError("app_store_unexpected_status", {}),
    });
    await expect(
      broken.verifyPurchase(signAppleJws(tx()), USER, SIGNAL),
    ).rejects.toThrow("app_store_unexpected_status");
    const wrongApp = makeVerifier({
      api: () => ({
        signedTransactionInfo: signAppleJws(
          tx({ bundleId: "com.example.other" }),
        ),
        signedRenewalInfo: null,
        status: 1,
      }),
    });
    await expect(
      wrongApp.verifyPurchase(signAppleJws(tx()), USER, SIGNAL),
    ).rejects.toThrow("app_store_answer_invalid");
  });

  test("the sweep's current state is Apple's answer for the stored subscription, or none without one", async () => {
    expect(await makeVerifier().current("original-1", USER, SIGNAL)).toBeNull();
    const apple = makeVerifier({ api: () => answer(2) });
    expect(
      verified((await apple.current("original-1", "x", SIGNAL))!).snapshot,
    ).toMatchObject({
      state: "lapsed",
      tenantId: USER,
    });
    expect(
      await makeVerifier({ api: () => null }).current(
        "original-1",
        USER,
        SIGNAL,
      ),
    ).toBeNull();
  });
});

describe("a notification", () => {
  const notify = (
    type: string,
    options: {
      subtype?: string;
      status?: number;
      transaction?: Record<string, unknown>;
      renewal?: Record<string, unknown>;
      signedDate?: number;
    } = {},
  ) =>
    makeVerifier().notification(
      appleNotification({
        type,
        uuid: `uuid-${type}`,
        signedDate: options.signedDate ?? NOW - 100,
        transaction: tx(options.transaction),
        ...(options.subtype === undefined ? {} : { subtype: options.subtype }),
        ...(options.status === undefined ? {} : { status: options.status }),
        ...(options.renewal === undefined ? {} : { renewal: options.renewal }),
      }),
    );
  const event = (check: r<ReturnType<typeof notify>>) => {
    if (check.kind !== "event") throw new Error(`Got ${check.kind}`);
    return check;
  };

  test.each([
    ["DID_RENEW", { status: 1 }, "active"],
    [
      "EXPIRED",
      { status: 2, transaction: { expiresDate: NOW - 100 } },
      "lapsed",
    ],
    ["EXPIRED", { transaction: { expiresDate: NOW - 100 } }, "lapsed"],
    ["DID_FAIL_TO_RENEW", { subtype: "GRACE_PERIOD" }, "grace"],
    [
      "DID_FAIL_TO_RENEW",
      { transaction: { expiresDate: NOW - 100 } },
      "lapsed",
    ],
    ["REFUND", { transaction: { revocationDate: NOW - 50 } }, "refunded"],
    ["REVOKE", { transaction: { revocationDate: NOW - 50 } }, "revoked"],
  ] as const)("%s reads as its state", (type, options, state) => {
    expect(event(notify(type, options)).snapshot.state).toBe(state);
  });

  test("carries the event id, the payer's id and the order of the event", () => {
    const check = event(
      notify("DID_RENEW", { status: 1, signedDate: NOW - 7 }),
    );
    expect(check.eventId).toBe("uuid-DID_RENEW");
    expect(check.snapshot).toMatchObject({ tenantId: USER, eventAt: NOW - 7 });
  });

  test("a grace period runs to the end Apple names, and a lapse after it ends then", () => {
    const grace = event(
      notify("DID_FAIL_TO_RENEW", {
        subtype: "GRACE_PERIOD",
        transaction: { expiresDate: NOW - DAY },
        renewal: { gracePeriodExpiresDate: NOW + 5 * DAY },
      }),
    );
    expect(grace.snapshot).toMatchObject({
      state: "grace",
      accessUntil: NOW + 5 * DAY,
    });
    const lapsed = event(
      notify("GRACE_PERIOD_EXPIRED", {
        status: 2,
        transaction: { expiresDate: NOW - 20 * DAY },
        renewal: { gracePeriodExpiresDate: NOW - 4 * DAY },
      }),
    );
    expect(lapsed.snapshot).toMatchObject({
      state: "lapsed",
      accessUntil: NOW - 4 * DAY,
    });
  });

  test("a test ping and a subscription bought outside the app change nothing", () => {
    const ping = signAppleJws({
      notificationType: "TEST",
      notificationUUID: "uuid-test",
      signedDate: NOW - 1,
    });
    expect(makeVerifier().notification(ping)).toEqual({ kind: "ignored" });
    expect(
      notify("DID_RENEW", {
        status: 1,
        transaction: { appAccountToken: undefined },
      }),
    ).toEqual({ kind: "ignored" });
  });

  test("a forged notification, one for another app and one with an unknown product are refused", () => {
    const forged = appleNotification(
      {
        type: "REFUND",
        uuid: "uuid-forged",
        signedDate: NOW - 1,
        transaction: tx(),
      },
      { chain: "rogue" },
    );
    expect(makeVerifier().notification(forged)).toEqual({
      kind: "refused",
      reason: "invalid_proof",
    });
    expect(
      notify("DID_RENEW", { transaction: { bundleId: "com.example.other" } }),
    ).toEqual({
      kind: "refused",
      reason: "wrong_app",
    });
    expect(
      notify("DID_RENEW", { transaction: { productId: "other" } }),
    ).toEqual({
      kind: "refused",
      reason: "unknown_product",
    });
  });
});
