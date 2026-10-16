import { createLogger } from "@server/common/platform/logger";
import { createApnsSender } from "@server/notification-relay/adapters/apns";
import { createHttp2Transport } from "@server/notification-relay/adapters/apns-http2";
import { createFcmSender } from "@server/notification-relay/adapters/fcm";
import {
  APNS_PAYLOAD_BYTES,
  APNS_TOKEN_REFRESH_MS,
  FCM_DATA_BYTES,
  PLATFORM_RESPONSE_BYTES,
} from "@server/notification-relay/limits";
import type { ForwardRequest } from "@server/notification-relay/sender";
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createManualClock } from "../../support/clock";
import { apnsKey, serviceAccount } from "../../support/relay-keys";
import {
  readJwt,
  startFakeApns,
  startFakeFcm,
} from "../../support/relay-platforms";

const NOW = 1_800_000_000_000;
const APNS_DEVICE = "0f".repeat(32);
const signal = () => AbortSignal.timeout(5000);

function capturedLogger() {
  const lines: string[] = [];
  const logger = createLogger({
    service: "notification-relay",
    sink: (line) => lines.push(line),
    strict: true,
  });
  return { lines, logger };
}

function forward(
  destination: r<ForwardRequest["destination"]>,
  bytes: number,
  extra: r<Partial<ForwardRequest>> = {},
): ForwardRequest {
  return {
    destination,
    data: {
      registration: "registration-1",
      encoding: "aes128gcm",
      body: randomBytes(bytes).toString("base64url"),
    },
    wake: { registration: "registration-1" },
    ttlSeconds: 3600,
    urgency: "high",
    ...extra,
  };
}

async function apnsHarness() {
  const fake = await startFakeApns();
  const { lines, logger } = capturedLogger();
  const clock = createManualClock(NOW);
  const key = apnsKey();
  const transport = createHttp2Transport(logger, PLATFORM_RESPONSE_BYTES);
  const sender = createApnsSender(
    {
      teamId: "TEAM123456",
      keyId: "KEY1234567",
      privateKey: key.privateKey,
      topic: "computer.telephone.messenger",
    },
    transport,
    { production: fake.origin, sandbox: fake.origin },
    clock,
    {
      tokenRefreshMs: APNS_TOKEN_REFRESH_MS,
      payloadBytes: APNS_PAYLOAD_BYTES,
      requestTimeoutMs: 5000,
    },
  );
  return {
    fake,
    clock,
    key,
    sender,
    lines,
    close: async () => {
      await sender.close();
      await fake.close();
    },
  };
}

describe("APNs sender over HTTP/2", () => {
  test("sends a token-authenticated mutable alert carrying the opaque payload", async () => {
    const apns = await apnsHarness();
    try {
      const request = forward(
        { platform: "apns", environment: "production", token: APNS_DEVICE },
        512,
        { topic: "chat-7", urgency: "low" },
      );
      expect(await apns.sender.send(request, signal())).toEqual({
        kind: "sent",
        wake: false,
      });
      const call = apns.fake.calls[0];
      expect(call?.path).toBe(`/3/device/${APNS_DEVICE}`);
      expect(call?.headers).toMatchObject({
        ":method": "POST",
        "apns-topic": "computer.telephone.messenger",
        "apns-push-type": "alert",
        "apns-priority": "5",
        "apns-expiration": String(NOW / 1000 + 3600),
        "apns-collapse-id": "chat-7",
        "content-type": "application/json",
      });
      const jwt = (call?.headers.authorization ?? "").replace(/^bearer /, "");
      expect(readJwt(jwt, apns.key.publicKey, "ES256")).toEqual({
        header: { alg: "ES256", kid: "KEY1234567" },
        claims: { iss: "TEAM123456", iat: NOW / 1000 },
      });
      expect(JSON.parse(call?.body ?? "")).toEqual({
        aps: {
          alert: { body: "New message" },
          "mutable-content": 1,
          sound: "default",
        },
        ...request.data,
      });
    } finally {
      await apns.close();
    }
  });

  test("reuses one connection and one provider token, and refreshes the token when it ages or APNs refuses it", async () => {
    const apns = await apnsHarness();
    try {
      const destination = {
        platform: "apns",
        environment: "sandbox",
        token: APNS_DEVICE,
      } as const;
      await apns.sender.send(forward(destination, 32), signal());
      await apns.sender.send(forward(destination, 32), signal());
      expect(apns.fake.sessions()).toBe(1);
      const tokens = () =>
        apns.fake.calls.map((call) => call.headers.authorization);
      expect(new Set(tokens()).size).toBe(1);
      apns.clock.advance(APNS_TOKEN_REFRESH_MS);
      await apns.sender.send(forward(destination, 32), signal());
      expect(new Set(tokens()).size).toBe(2);
      apns.fake.reply({
        status: 403,
        body: JSON.stringify({ reason: "ExpiredProviderToken" }),
      });
      expect(
        await apns.sender.send(forward(destination, 32), signal()),
      ).toEqual({ kind: "failed", code: "ExpiredProviderToken", status: 403 });
      apns.clock.advance(1000);
      await apns.sender.send(forward(destination, 32), signal());
      expect(new Set(tokens()).size).toBe(3);
    } finally {
      await apns.close();
    }
  });

  test("sends a wake-up when the payload exceeds APNs's bound, and maps refusals", async () => {
    const apns = await apnsHarness();
    try {
      const destination = {
        platform: "apns",
        environment: "production",
        token: APNS_DEVICE,
      } as const;
      expect(
        await apns.sender.send(forward(destination, 4096), signal()),
      ).toEqual({ kind: "sent", wake: true });
      expect(JSON.parse(apns.fake.calls[0]?.body ?? "")).toEqual({
        aps: {
          alert: { body: "New message" },
          "mutable-content": 1,
          sound: "default",
        },
        registration: "registration-1",
      });
      apns.fake.reply({
        status: 410,
        body: JSON.stringify({ reason: "Unregistered", timestamp: NOW }),
      });
      apns.fake.reply({
        status: 400,
        body: JSON.stringify({ reason: "BadDeviceToken" }),
      });
      apns.fake.reply({
        status: 429,
        body: JSON.stringify({ reason: "TooManyRequests" }),
        headers: { "retry-after": "12" },
      });
      apns.fake.reply({ status: 500, body: "not json" });
      const outcomes = [];
      for (let index = 0; index < 4; index++)
        outcomes.push(
          await apns.sender.send(forward(destination, 32), signal()),
        );
      expect(outcomes).toEqual([
        { kind: "destination_invalid", code: "Unregistered" },
        { kind: "destination_invalid", code: "BadDeviceToken" },
        {
          kind: "failed",
          code: "TooManyRequests",
          status: 429,
          retryAfterMs: 12_000,
        },
        { kind: "failed", code: "unknown", status: 500 },
      ]);
    } finally {
      await apns.close();
    }
  });

  test("a dropped connection is replaced on the next request; a refused one is an error", async () => {
    const apns = await apnsHarness();
    const destination = {
      platform: "apns",
      environment: "production",
      token: APNS_DEVICE,
    } as const;
    try {
      await apns.sender.send(forward(destination, 32), signal());
      await apns.fake.drop();
      // A request that races the client noticing the drop fails like any connection error; the next reconnects.
      const racing = await apns.sender
        .send(forward(destination, 32), signal())
        .then(
          (outcome) => outcome.kind,
          (error: unknown) => (error as { code?: string }).code ?? "",
        );
      expect(["sent", "apns_request_failed"]).toContain(racing);
      expect(
        await apns.sender.send(forward(destination, 32), signal()),
      ).toEqual({ kind: "sent", wake: false });
      expect(apns.fake.sessions()).toBe(1);
      await apns.fake.close();
      await expect(
        apns.sender.send(forward(destination, 32), signal()),
      ).rejects.toMatchObject({ code: "apns_request_failed" });
      expect(apns.lines.join("")).toContain("apns.connection_error");
    } finally {
      await apns.sender.close();
    }
  });
});

async function fcmHarness() {
  const fake = startFakeFcm();
  const { lines, logger } = capturedLogger();
  const clock = createManualClock(NOW);
  const { account, publicKey } = serviceAccount(fake.tokenUri);
  fake.trust(publicKey);
  const sender = createFcmSender(
    account,
    fetch,
    fake.base,
    clock,
    {
      dataBytes: FCM_DATA_BYTES,
      doorbellTtlSeconds: 3600,
      assertionTtlSeconds: 3600,
      renewBeforeMs: 300_000,
      requestTimeoutMs: 5000,
    },
    logger,
  );
  return { fake, clock, sender, lines, publicKey, account };
}

describe("FCM HTTP v1 sender", () => {
  test("exchanges a service-account assertion and sends a high-priority data message", async () => {
    const fcm = await fcmHarness();
    try {
      const request = forward({ platform: "fcm", token: "fcm-token-1" }, 600, {
        topic: "chat-7",
        ttlSeconds: 120,
      });
      expect(await fcm.sender.send(request, signal())).toEqual({
        kind: "sent",
        wake: false,
      });
      const form = new URLSearchParams(fcm.fake.tokenCalls[0]?.body);
      expect(form.get("grant_type")).toBe(
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
      );
      expect(
        readJwt(form.get("assertion") ?? "", fcm.publicKey, "RS256")?.claims,
      ).toEqual({
        iss: fcm.account.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: fcm.fake.tokenUri,
        iat: NOW / 1000,
        exp: NOW / 1000 + 3600,
      });
      const call = fcm.fake.calls[0];
      expect(call?.path).toBe("/v1/projects/relay-test-project/messages:send");
      expect(call?.headers.authorization).toBe("Bearer access-1");
      expect(JSON.parse(call?.body ?? "")).toEqual({
        message: {
          token: "fcm-token-1",
          data: request.data,
          android: { priority: "HIGH", ttl: "120s", collapse_key: "chat-7" },
        },
      });
    } finally {
      await fcm.fake.close();
    }
  });

  test("rings a feed doorbell: a type and nothing else, at normal priority, collapsed (M4d)", async () => {
    const fcm = await fcmHarness();
    try {
      const destination = { platform: "fcm", token: "fcm-token-1" } as const;
      expect(await fcm.sender.ring!(destination, signal())).toEqual({
        kind: "sent",
        wake: false,
      });
      expect(JSON.parse(fcm.fake.calls[0]?.body ?? "")).toEqual({
        message: {
          token: "fcm-token-1",
          data: { type: "feed" },
          android: { priority: "NORMAL", ttl: "3600s", collapse_key: "feed" },
        },
      });
      fcm.fake.reply({
        status: 404,
        body: JSON.stringify({ error: { status: "NOT_FOUND" } }),
      });
      expect(await fcm.sender.ring!(destination, signal())).toEqual({
        kind: "destination_invalid",
        code: "NOT_FOUND",
      });
      // APNs shows only alerts until M4c, so its sender has no doorbell, and an FCM one refuses an APNs token.
      expect(() =>
        fcm.sender.ring!(
          { platform: "apns", environment: "sandbox", token: "ab".repeat(32) },
          signal(),
        ),
      ).toThrow("fcm_destination_invalid");
    } finally {
      await fcm.fake.close();
    }
  });

  test("shares one access token until shortly before expiry and exchanges again after a 401", async () => {
    const fcm = await fcmHarness();
    try {
      const destination = { platform: "fcm", token: "fcm-token-1" } as const;
      await Promise.all([
        fcm.sender.send(forward(destination, 32), signal()),
        fcm.sender.send(forward(destination, 32), signal()),
      ]);
      expect(fcm.fake.tokenCalls).toHaveLength(1);
      fcm.clock.advance(3600_000 - 300_000);
      await fcm.sender.send(forward(destination, 32), signal());
      expect(fcm.fake.tokenCalls).toHaveLength(2);
      fcm.fake.reply({
        status: 401,
        body: JSON.stringify({ error: { status: "UNAUTHENTICATED" } }),
      });
      expect(await fcm.sender.send(forward(destination, 32), signal())).toEqual(
        {
          kind: "failed",
          code: "UNAUTHENTICATED",
          status: 401,
        },
      );
      await fcm.sender.send(forward(destination, 32), signal());
      expect(fcm.fake.tokenCalls).toHaveLength(3);
      expect(fcm.fake.calls.map((call) => call.headers.authorization)).toEqual([
        "Bearer access-1",
        "Bearer access-1",
        "Bearer access-2",
        "Bearer access-2",
        "Bearer access-3",
      ]);
      expect(fcm.lines.join("")).not.toContain("access-");
    } finally {
      await fcm.fake.close();
    }
  });

  test("sends a wake-up past FCM's data bound and maps refusals", async () => {
    const fcm = await fcmHarness();
    try {
      const destination = { platform: "fcm", token: "fcm-token-1" } as const;
      expect(
        await fcm.sender.send(forward(destination, 4096), signal()),
      ).toEqual({ kind: "sent", wake: true });
      expect(JSON.parse(fcm.fake.calls[0]?.body ?? "").message.data).toEqual({
        registration: "registration-1",
      });
      const fcmError = (status: string, errorCode?: string) =>
        JSON.stringify({
          error: {
            status,
            details: [
              {
                "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                ...(errorCode === undefined ? {} : { errorCode }),
              },
            ],
          },
        });
      fcm.fake.reply({
        status: 404,
        body: fcmError("NOT_FOUND", "UNREGISTERED"),
      });
      fcm.fake.reply({
        status: 403,
        body: fcmError("PERMISSION_DENIED", "SENDER_ID_MISMATCH"),
      });
      fcm.fake.reply({
        status: 429,
        body: fcmError("RESOURCE_EXHAUSTED", "QUOTA_EXCEEDED"),
        headers: { "retry-after": "30" },
      });
      fcm.fake.reply({ status: 400, body: fcmError("INVALID_ARGUMENT") });
      // A project whose FCM API is off, or a service account without the send permission.
      for (const reason of ["SERVICE_DISABLED", "IAM_PERMISSION_DENIED"])
        fcm.fake.reply({
          status: 403,
          body: JSON.stringify({
            error: {
              status: "PERMISSION_DENIED",
              details: [
                { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason },
              ],
            },
          }),
        });
      const outcomes = [];
      for (let index = 0; index < 6; index++)
        outcomes.push(
          await fcm.sender.send(forward(destination, 32), signal()),
        );
      expect(outcomes).toEqual([
        { kind: "destination_invalid", code: "UNREGISTERED" },
        { kind: "destination_invalid", code: "SENDER_ID_MISMATCH" },
        {
          kind: "failed",
          code: "QUOTA_EXCEEDED",
          status: 429,
          retryAfterMs: 30_000,
        },
        { kind: "failed", code: "INVALID_ARGUMENT", status: 400 },
        { kind: "failed", code: "SERVICE_DISABLED", status: 403 },
        { kind: "failed", code: "IAM_PERMISSION_DENIED", status: 403 },
      ]);
    } finally {
      await fcm.fake.close();
    }
  });

  test("a refused token exchange is an error that names no credential", async () => {
    const fcm = await fcmHarness();
    try {
      fcm.fake.replyToken({ status: 400, body: '{"error":"invalid_grant"}' });
      await expect(
        fcm.sender.send(
          forward({ platform: "fcm", token: "fcm-token-1" }, 32),
          signal(),
        ),
      ).rejects.toMatchObject({ code: "fcm_auth_failed" });
      expect(fcm.lines.join("")).toContain('"event":"fcm.auth_failed"');
      expect(fcm.fake.calls).toHaveLength(0);
    } finally {
      await fcm.fake.close();
    }
  });
});
