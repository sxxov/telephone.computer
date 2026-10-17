import {
  createGoogleVerifier,
  type DeveloperNotification,
  type PlayDeveloperApi,
} from "@server/api/billing/google";
import { monthBefore } from "@common/contracts/plans";
import { createPubSubVerifier } from "@server/api/billing/pubsub";
import { createLogger } from "@server/common/platform/logger";
import { describe, expect, test } from "bun:test";
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
} from "jose";
import {
  PLAY_PACKAGE,
  playNotification,
  playSubscription,
} from "../../support/store-play";
import { testStoreProducts } from "../../support/store-products";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;
const USER = "0192f0aa-0000-7000-8000-000000000001";
const SIGNAL = new AbortController().signal;
const logger = createLogger({ service: "test", strict: true, sink: () => {} });

function makeVerifier(
  purchases: r<Record<string, unknown>>,
  options: { sandbox?: boolean } = {},
) {
  const api: PlayDeveloperApi = {
    subscription: (token) => Promise.resolve(purchases[token] ?? null),
    cancel: (token) =>
      Promise.resolve(token in purchases ? "cancelled" : "gone"),
  };
  return createGoogleVerifier({
    config: {
      packageName: PLAY_PACKAGE,
      products: testStoreProducts().googlePlay,
      allowSandbox: options.sandbox ?? true,
    },
    api,
    clock: { now: () => NOW },
    logger,
  });
}
const sub = (options: Parameters<typeof playSubscription>[1] = {}) =>
  playSubscription(USER, { expiryTime: NOW + 20 * DAY, ...options });

describe("a purchase the app sends", () => {
  test.each([
    ["SUBSCRIPTION_STATE_ACTIVE", "active", NOW + 20 * DAY],
    ["SUBSCRIPTION_STATE_CANCELED", "active", NOW + 20 * DAY],
    ["SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "grace", NOW + 20 * DAY],
  ] as const)(
    "%s reads as %s until the period ends",
    async (state, expected, until) => {
      const check = await makeVerifier({
        token: sub({ state }),
      }).verifyPurchase("token", USER, SIGNAL);
      expect(check).toEqual({
        kind: "verified",
        snapshot: {
          store: "google_play",
          storeRef: "token",
          tenantId: USER,
          productId: "space1",
          plan: "personal",
          slot: 1,
          state: expected,
          accessUntil: until,
          // The plans bill monthly, so the period began a month before Play's expiry.
          periodStart: monthBefore(NOW + 20 * DAY),
          periodEnd: NOW + 20 * DAY,
          eventAt: NOW,
          replaces: null,
          // Play names no plan for a scheduled base plan change.
          pendingPlan: null,
        },
      });
    },
  );

  test.each([
    "SUBSCRIPTION_STATE_ON_HOLD",
    "SUBSCRIPTION_STATE_PAUSED",
    "SUBSCRIPTION_STATE_EXPIRED",
  ] as const)(
    "%s is lapsed, with no access claimed in the future",
    async (state) => {
      const check = await makeVerifier({
        token: sub({ state }),
      }).verifyPurchase("token", USER, SIGNAL);
      expect(check).toMatchObject({
        kind: "verified",
        snapshot: { state: "lapsed", accessUntil: NOW },
      });
    },
  );

  test("carries the token this one replaces, and waits while the payment is pending", async () => {
    const replaced = makeVerifier({ token: sub({ linked: "old-token" }) });
    expect(await replaced.verifyPurchase("token", USER, SIGNAL)).toMatchObject({
      kind: "verified",
      snapshot: { replaces: "old-token" },
    });
    const pending = makeVerifier({
      token: sub({ state: "SUBSCRIPTION_STATE_PENDING" }),
    });
    expect(await pending.verifyPurchase("token", USER, SIGNAL)).toEqual({
      kind: "pending",
    });
  });

  test.each([
    ["a token Play does not know", {}, "invalid_proof"],
    [
      "another account's purchase",
      { token: sub({ account: "someone-else" }) },
      "wrong_account",
    ],
    [
      "a purchase with no account id",
      { token: sub({ account: null }) },
      "wrong_account",
    ],
    [
      "another product",
      { token: sub({ productId: "other" }) },
      "unknown_product",
    ],
    [
      "a base plan the product does not have",
      { token: sub({ basePlan: "enterprise" }) },
      "unknown_product",
    ],
    [
      "a purchase that names no base plan",
      { token: sub({ basePlan: null }) },
      "unknown_product",
    ],
    [
      "a slot the owner has not created",
      { token: sub({ productId: "space3" }) },
      "unknown_product",
    ],
    [
      "a cancelled pending purchase",
      { token: sub({ state: "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED" }) },
      "invalid_proof",
    ],
    [
      "an answer of the wrong shape",
      { token: { subscriptionState: 7 } },
      "invalid_proof",
    ],
  ] as const)("refuses %s", async (_name, purchases, reason) => {
    const check = await makeVerifier(purchases).verifyPurchase(
      "token",
      USER,
      SIGNAL,
    );
    expect(check).toEqual({ kind: "refused", reason });
  });

  test("refuses a test purchase when the server does not accept them", async () => {
    const verifier = makeVerifier(
      { token: sub({ test: true }) },
      { sandbox: false },
    );
    expect(await verifier.verifyPurchase("token", USER, SIGNAL)).toEqual({
      kind: "refused",
      reason: "sandbox_refused",
    });
    const open = makeVerifier({ token: sub({ test: true }) });
    expect((await open.verifyPurchase("token", USER, SIGNAL)).kind).toBe(
      "verified",
    );
  });
});

describe("the sweep's current state", () => {
  test("is Play's answer for the stored token, or none when Play has forgotten it", async () => {
    const verifier = makeVerifier({
      token: sub({ state: "SUBSCRIPTION_STATE_EXPIRED" }),
    });
    expect(
      await verifier.current("token", "stored-tenant", SIGNAL),
    ).toMatchObject({
      kind: "verified",
      snapshot: { state: "lapsed", tenantId: "stored-tenant" },
    });
    expect(await verifier.current("gone", USER, SIGNAL)).toBeNull();
  });
});

describe("a Real-time Developer Notification", () => {
  const notify = (
    body: r<Record<string, unknown>>,
    purchases: Record<string, unknown> = { token: sub() },
  ) =>
    makeVerifier(purchases).notification(
      "message-1",
      body as DeveloperNotification,
      SIGNAL,
    );

  test("is answered by reading the token again: renewed, held and ended purchases read as Play says", async () => {
    expect(await notify(playNotification("token", { type: 2 }))).toMatchObject({
      kind: "event",
      eventId: "message-1",
      snapshot: { state: "active", tenantId: USER, storeRef: "token" },
    });
    expect(
      await notify(playNotification("token", { type: 5 }), {
        token: sub({ state: "SUBSCRIPTION_STATE_ON_HOLD" }),
      }),
    ).toMatchObject({ kind: "event", snapshot: { state: "lapsed" } });
  });

  test("a revocation and a voided purchase end the subscription when Play announced them", async () => {
    expect(await notify(playNotification("token", { type: 12 }))).toMatchObject(
      {
        kind: "event",
        snapshot: { state: "revoked", accessUntil: NOW },
      },
    );
    expect(
      await notify(playNotification("token", { voided: { productType: 1 } })),
    ).toMatchObject({
      kind: "event",
      snapshot: { state: "refunded", accessUntil: NOW },
    });
  });

  test("changes nothing for a test ping, a one-time product, a voided one-time purchase, an unknown token, or one with no account", async () => {
    expect(await notify(playNotification("token", { test: true }))).toEqual({
      kind: "ignored",
    });
    expect(await notify(playNotification("token", { oneTime: true }))).toEqual({
      kind: "ignored",
    });
    expect(
      await notify(playNotification("token", { voided: { productType: 2 } })),
    ).toEqual({ kind: "ignored" });
    expect(await notify(playNotification("unknown"))).toEqual({
      kind: "ignored",
    });
    expect(
      await notify(playNotification("token"), {
        token: sub({ account: null }),
      }),
    ).toEqual({ kind: "ignored" });
    expect(
      await notify(playNotification("token"), {
        token: sub({ state: "SUBSCRIPTION_STATE_PENDING" }),
      }),
    ).toEqual({ kind: "ignored" });
  });

  test("another app's notification is refused", async () => {
    expect(
      await notify(
        playNotification("token", { packageName: "com.example.other" }),
      ),
    ).toEqual({ kind: "refused", reason: "wrong_app" });
  });
});

describe("Pub/Sub's push", () => {
  const AUDIENCE = "https://api.example.test/webhooks/google-play";
  const PUSHER = "pusher@example-project.iam.gserviceaccount.com";

  async function setup() {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk: JWK = {
      ...(await exportJWK(publicKey)),
      kid: "k1",
      alg: "RS256",
      use: "sig",
    };
    const verifier = createPubSubVerifier({
      keys: createLocalJWKSet({ keys: [jwk] }),
      audience: AUDIENCE,
      serviceAccount: PUSHER,
      clock: { now: () => NOW },
      toleranceS: 30,
      logger,
    });
    const token = (claims: Record<string, unknown> = {}, expiresInS = 600) =>
      new SignJWT({ email: PUSHER, email_verified: true, ...claims })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer("https://accounts.google.com")
        .setAudience(AUDIENCE)
        .setIssuedAt(Math.floor(NOW / 1000))
        .setExpirationTime(Math.floor(NOW / 1000) + expiresInS)
        .sign(privateKey);
    return { verifier, token };
  }
  const envelope = (notification: unknown) => ({
    message: {
      data: Buffer.from(JSON.stringify(notification)).toString("base64"),
      messageId: "message-7",
    },
    subscription: "projects/p/subscriptions/s",
  });

  test("a message from the configured service account is decoded", async () => {
    const { verifier, token } = await setup();
    const body = envelope(playNotification("token"));
    expect(await verifier.check(`Bearer ${await token()}`, body)).toMatchObject(
      {
        kind: "message",
        messageId: "message-7",
        notification: playNotification("token"),
      },
    );
  });

  test("anything else is unauthenticated: no token, another account, an unverified email, another audience, an expired or unsigned token", async () => {
    const { verifier, token } = await setup();
    const body = envelope(playNotification("token"));
    const other = await generateKeyPair("RS256");
    const unsigned = await new SignJWT({ email: PUSHER, email_verified: true })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer("https://accounts.google.com")
      .setAudience(AUDIENCE)
      .setExpirationTime(Math.floor(NOW / 1000) + 600)
      .sign(other.privateKey);
    const wrongAudience = await new SignJWT({
      email: PUSHER,
      email_verified: true,
    })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer("https://accounts.google.com")
      .setAudience("https://elsewhere.example.test/")
      .setExpirationTime(Math.floor(NOW / 1000) + 600)
      .sign((await generateKeyPair("RS256")).privateKey);
    for (const header of [
      undefined,
      "Basic abc",
      "Bearer garbage",
      `Bearer ${await token({ email: "other@example.test" })}`,
      `Bearer ${await token({ email_verified: false })}`,
      `Bearer ${await token({}, -600)}`,
      `Bearer ${unsigned}`,
      `Bearer ${wrongAudience}`,
    ])
      expect(await verifier.check(header, body)).toEqual({
        kind: "unauthenticated",
      });
  });

  test("a body that is not a notification is invalid", async () => {
    const { verifier, token } = await setup();
    const header = `Bearer ${await token()}`;
    expect(await verifier.check(header, { nope: true })).toEqual({
      kind: "invalid",
    });
    expect(
      await verifier.check(header, {
        message: {
          data: Buffer.from("not json").toString("base64"),
          messageId: "m",
        },
      }),
    ).toEqual({ kind: "invalid" });
    expect(await verifier.check(header, envelope({ packageName: 7 }))).toEqual({
      kind: "invalid",
    });
  });
});

describe("closing a deleted account's subscription", () => {
  test("asks Play to cancel the token and answers what Play said", async () => {
    const verifier = makeVerifier({ token: sub() });
    expect(await verifier.close("token", SIGNAL)).toBe("cancelled");
    expect(await verifier.close("unknown", SIGNAL)).toBe("gone");
  });

  test("lets a failure to reach Play through, for the sweep to try again", async () => {
    const api: PlayDeveloperApi = {
      subscription: () => Promise.resolve(null),
      cancel: () => Promise.reject(new Error("play_unreachable")),
    };
    const verifier = createGoogleVerifier({
      config: {
        packageName: PLAY_PACKAGE,
        products: testStoreProducts().googlePlay,
        allowSandbox: true,
      },
      api,
      clock: { now: () => NOW },
      logger,
    });
    await expect(verifier.close("token", SIGNAL)).rejects.toThrow(
      "play_unreachable",
    );
  });
});
