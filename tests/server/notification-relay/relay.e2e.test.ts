import { PushData } from "@common/contracts/http/push";
import { MAX_SOURCE_PUSH_BYTES } from "@server/notification-relay/limits";
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { startRelayHarness } from "../../support/relay-harness";

const IPHONE = "1a".repeat(32);
const IPHONE_REPLACED = "2b".repeat(32);
const ANDROID = "android-device-token:APA91b_relay_e2e";
const encrypted = { "content-encoding": "aes128gcm", ttl: "600" };

function forwarded(body: string) {
  return PushData.assert(JSON.parse(body));
}

describe("notification relay end to end", () => {
  test("a source push reaches an iPhone and an Android phone as its opaque ciphertext, once", async () => {
    const relay = await startRelayHarness();
    try {
      const iphone = await relay.register({
        platform: "apns",
        environment: "production",
        token: IPHONE,
      });
      const android = await relay.register(
        { platform: "fcm", token: ANDROID },
        "device-2",
      );
      const ciphertext = randomBytes(700);
      const headers = { ...encrypted, urgency: "high", topic: "chat-1" };
      for (const registration of [iphone, android]) {
        const response = await relay.push(
          registration.path,
          ciphertext,
          headers,
        );
        expect(response.status).toBe(201);
        expect(response.headers.get("location")).toMatch(
          /^\/push\/messages\/[0-9a-f]{32}$/,
        );
        expect(response.headers.get("ttl")).toBe("600");
      }
      const apnsCall = relay.apns.calls[0];
      expect(apnsCall?.path).toBe(`/3/device/${IPHONE}`);
      expect(apnsCall?.headers["apns-collapse-id"]).toBe("chat-1");
      const fcmCall = JSON.parse(relay.fcm.calls[0]?.body ?? "");
      expect(fcmCall.message.token).toBe(ANDROID);
      expect(fcmCall.message.android).toEqual({
        priority: "HIGH",
        ttl: "600s",
        collapse_key: "chat-1",
      });
      const expected = {
        encoding: "aes128gcm" as const,
        body: ciphertext.toString("base64url"),
      };
      expect(forwarded(apnsCall?.body ?? "")).toMatchObject({
        registration: iphone.registrationId,
        ...expected,
      });
      expect(PushData.assert(fcmCall.message.data)).toEqual({
        registration: android.registrationId,
        ...expected,
      });
      // The source retries the same request: answered, not delivered again.
      const repeat = await relay.push(iphone.path, ciphertext, headers);
      expect(repeat.status).toBe(201);
      expect(relay.apns.calls).toHaveLength(1);
      const legacy = await relay.push(iphone.path, randomBytes(300), {
        "content-encoding": "aesgcm",
        "crypto-key": "dh=BPublicKeyOfTheSourceForThisMessage",
        encryption: "salt=perMessageSalt",
      });
      expect(legacy.status).toBe(201);
      expect(forwarded(relay.apns.calls[1]?.body ?? "")).toMatchObject({
        encoding: "aesgcm",
        cryptoKey: "dh=BPublicKeyOfTheSourceForThisMessage",
        encryption: "salt=perMessageSalt",
      });
      const logs = relay.lines.join("");
      for (const secret of [
        ciphertext.toString("base64url").slice(0, 48),
        ciphertext.toString("hex").slice(0, 48),
        iphone.path.split("/")[2] ?? "",
        iphone.manageToken,
        "perMessageSalt",
      ])
        expect(logs).not.toContain(secret);
      expect(logs).toContain('"route":"/push/:token"');
    } finally {
      await relay.close();
    }
  });

  test("Instagram and Messenger pushes (legacy aesgcm with a VAPID key, as mautrix-meta registers) reach an Android phone as the same data message", async () => {
    const relay = await startRelayHarness();
    try {
      const networks = ["instagram", "facebook_messenger"] as const;
      const sent = [];
      for (const [index, network] of networks.entries()) {
        const android = await relay.register(
          { platform: "fcm", token: `${ANDROID}-${network}` },
          `device-${index + 2}`,
          network,
        );
        const ciphertext = randomBytes(450);
        const headers = {
          "content-encoding": "aesgcm",
          "crypto-key": `dh=${randomBytes(65).toString("base64url")};p256ecdsa=${randomBytes(65).toString("base64url")}`,
          encryption: `salt=${randomBytes(16).toString("base64url")}`,
          authorization: "vapid t=header.claims.signature, k=publicKey",
          ttl: "86400",
          urgency: "high",
        };
        const response = await relay.push(android.path, ciphertext, headers);
        expect(response.status).toBe(201);
        const message = JSON.parse(relay.fcm.calls[index]?.body ?? "").message;
        expect(message.token).toBe(`${ANDROID}-${network}`);
        expect(message.android).toMatchObject({
          priority: "HIGH",
          ttl: "86400s",
        });
        expect(PushData.assert(message.data)).toEqual({
          registration: android.registrationId,
          encoding: "aesgcm",
          body: ciphertext.toString("base64url"),
          cryptoKey: headers["crypto-key"],
          encryption: headers.encryption,
        });
        sent.push(headers.encryption, ciphertext.toString("base64url"));
      }
      const logs = relay.lines.join("");
      for (const secret of sent.map((value) => value.slice(0, 24)))
        expect(logs).not.toContain(secret);
    } finally {
      await relay.close();
    }
  });

  test("refuses malformed pushes and unknown endpoints, and wakes the device for a payload-free push", async () => {
    const relay = await startRelayHarness();
    try {
      const iphone = await relay.register({
        platform: "apns",
        environment: "sandbox",
        token: IPHONE,
      });
      const body = randomBytes(100);
      const statuses = [];
      for (const [path, payload, headers] of [
        [`/push/${"A".repeat(43)}`, body, encrypted],
        ["/push/short", body, encrypted],
        [iphone.path, body, {}],
        [iphone.path, body, { "content-encoding": "aesgcm" }],
        [iphone.path, body, { "content-encoding": "gzip" }],
        [iphone.path, body, { ...encrypted, ttl: "-1" }],
        [iphone.path, body, { ...encrypted, urgency: "urgent" }],
        [iphone.path, body, { ...encrypted, topic: "x".repeat(33) }],
        [iphone.path, randomBytes(MAX_SOURCE_PUSH_BYTES + 1), encrypted],
      ] as const)
        statuses.push((await relay.push(path, payload, headers)).status);
      expect(statuses).toEqual([404, 404, 400, 400, 400, 400, 400, 400, 413]);
      expect(relay.apns.calls).toHaveLength(0);
      const wake = await relay.push(iphone.path, new Uint8Array(), {
        ttl: "0",
      });
      expect(wake.status).toBe(201);
      expect(relay.apns.calls[0]?.headers["apns-expiration"]).toBe("0");
      const data = forwarded(relay.apns.calls[0]?.body ?? "");
      expect(data.registration).toBe(iphone.registrationId);
      expect(data.body).toBeUndefined();
    } finally {
      await relay.close();
    }
  });

  test("the API's device revocation ends that device's endpoints; malformed or unsigned ones change nothing", async () => {
    const relay = await startRelayHarness();
    try {
      const lost = await relay.register(
        { platform: "fcm", token: ANDROID },
        "device-lost",
      );
      const revoke = (path: string, authorization: string, body?: string) =>
        relay.call(path, {
          method: "DELETE",
          headers: { authorization },
          ...(body === undefined ? {} : { body }),
        });
      const signed = relay.revocation("user-1", "device-lost");
      const statuses = [];
      for (const [path, authorization, body] of [
        // A push capability is not a revocation, and a revocation names one device.
        ["/v2/devices/device-lost", relay.mint("user-1", "device-lost")],
        ["/v2/devices/device-other", signed],
        ["/v2/devices/device-lost?x=1", signed],
        ["/v2/devices/device-lost", signed, "{}"],
      ] as const)
        statuses.push((await revoke(path, authorization, body)).status);
      expect(statuses).toEqual([401, 401, 400, 400]);
      expect(
        (await relay.push(lost.path, randomBytes(64), encrypted)).status,
      ).toBe(201);
      const revoked = await revoke("/v2/devices/device-lost", signed);
      expect(revoked.status).toBe(200);
      expect(await revoked.json()).toEqual({
        kind: "device_revoked",
        registrations: 1,
      });
      expect(
        (await relay.push(lost.path, randomBytes(64), encrypted)).status,
      ).toBe(410);
      expect(relay.fcm.calls).toHaveLength(1);
      expect(relay.lines.join("")).toContain('"route":"/v2/devices/:deviceId"');
    } finally {
      await relay.close();
    }
  });

  test("rotation moves pushes to the new token; revocation and a rejected token end the endpoint", async () => {
    const relay = await startRelayHarness();
    try {
      const iphone = await relay.register({
        platform: "apns",
        environment: "production",
        token: IPHONE,
      });
      expect(
        await relay.change(iphone.registrationId, iphone.manageToken, "PUT", {
          platform: "apns",
          environment: "production",
          token: IPHONE_REPLACED,
        }),
      ).toEqual({ status: 200, result: { kind: "rotated" } });
      await relay.push(iphone.path, randomBytes(64), encrypted);
      expect(relay.apns.calls[0]?.path).toBe(`/3/device/${IPHONE_REPLACED}`);
      expect(
        await relay.change(iphone.registrationId, iphone.manageToken, "DELETE"),
      ).toEqual({ status: 200, result: { kind: "revoked" } });
      expect(
        (await relay.push(iphone.path, randomBytes(64), encrypted)).status,
      ).toBe(410);

      const android = await relay.register({ platform: "fcm", token: ANDROID });
      relay.fcm.reply({
        status: 404,
        body: JSON.stringify({
          error: {
            status: "NOT_FOUND",
            details: [
              {
                "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                errorCode: "UNREGISTERED",
              },
            ],
          },
        }),
      });
      expect(
        (await relay.push(android.path, randomBytes(64), encrypted)).status,
      ).toBe(410);
      expect(
        (await relay.push(android.path, randomBytes(64), encrypted)).status,
      ).toBe(410);
      expect(relay.fcm.calls).toHaveLength(1);
      expect(
        await relay.change(android.registrationId, android.manageToken, "PUT", {
          platform: "fcm",
          token: `${ANDROID}-new`,
        }),
      ).toEqual({ status: 410, result: { kind: "registration_revoked" } });
    } finally {
      await relay.close();
    }
  });

  test("a platform failure asks the source to retry, and the retry is delivered", async () => {
    const relay = await startRelayHarness();
    try {
      const iphone = await relay.register({
        platform: "apns",
        environment: "production",
        token: IPHONE,
      });
      relay.apns.reply({
        status: 503,
        body: JSON.stringify({ reason: "ServiceUnavailable" }),
      });
      const ciphertext = randomBytes(128);
      const failed = await relay.push(iphone.path, ciphertext, encrypted);
      expect(failed.status).toBe(503);
      expect(failed.headers.get("retry-after")).toBe("30");
      expect(
        (await relay.push(iphone.path, ciphertext, encrypted)).status,
      ).toBe(201);
      expect(relay.apns.calls).toHaveLength(2);
    } finally {
      await relay.close();
    }
  });

  test("registration requests are authenticated and strict; health, readiness and metrics answer", async () => {
    const relay = await startRelayHarness();
    try {
      const destination = { platform: "fcm", token: ANDROID };
      const post = (init: r<RequestInit>, query = "") =>
        relay.call(`/v2/registrations${query}`, { method: "POST", ...init });
      const body = JSON.stringify({ network: "whatsapp", destination });
      const authorization = relay.mint("user-1", "device-1");
      const statuses = [
        (await post({ body })).status,
        (
          await post({
            body,
            headers: { authorization: "Bearer forged.token" },
          })
        ).status,
        (
          await post({
            body: JSON.stringify({
              network: "whatsapp",
              destination,
              extra: 1,
            }),
            headers: { authorization },
          })
        ).status,
        (await post({ body: "{", headers: { authorization } })).status,
        (await post({ body, headers: { authorization } }, "?debug=1")).status,
        (
          await relay.call("/v2/registrations/not-a-registration", {
            method: "DELETE",
            headers: { authorization },
          })
        ).status,
      ];
      expect(statuses).toEqual([401, 401, 400, 400, 400, 401]);
      expect((await relay.call("/health")).status).toBe(200);
      const ready = await fetch(`${relay.privateOrigin}/ready`);
      expect(await ready.json()).toEqual({ kind: "ready" });
      await relay.register({ platform: "fcm", token: ANDROID });
      const registered = await relay.register(
        { platform: "apns", environment: "production", token: IPHONE },
        "device-2",
      );
      await relay.push(registered.path, randomBytes(64), encrypted);
      const metrics = await (
        await fetch(`${relay.privateOrigin}/metrics`)
      ).text();
      expect(metrics).toContain(
        'push_deliveries_total{kind="apns",state="payload"} 1',
      );
    } finally {
      await relay.close();
    }
  });
});
