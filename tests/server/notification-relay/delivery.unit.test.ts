import { DELIVERY_DEDUPE_WINDOW_MS } from "@server/notification-relay/limits";
import type { SendOutcome } from "@server/notification-relay/sender";
import { describe, expect, test } from "bun:test";
import {
  APNS_TOKEN,
  FCM_TOKEN,
  fakeSender,
  relayUnit,
  sourcePush,
} from "../../support/relay-unit";

const writes = new Set([
  "create",
  "rotate",
  "revoke",
  "claim",
  "markSent",
  "release",
  "revokeDestination",
]);

/** Every form a payload could take on its way to storage or a log line. */
function payloadForms(raw: r<Buffer>, extra: readonly string[] = []) {
  return [
    raw.toString("base64url"),
    raw.toString("base64"),
    raw.toString("hex"),
    raw.toString("latin1"),
    ...extra,
  ].map((form) => form.slice(0, 48));
}

describe("source push delivery", () => {
  test("forwards the ciphertext once and answers a repeat without a second notification", async () => {
    const apns = fakeSender();
    const relay = relayUnit({ apns: apns.sender });
    const registration = await relay.register("apns");
    const { push, raw } = sourcePush();
    const first = await relay.deliver(registration.token, push);
    expect(first.kind).toBe("forwarded");
    expect(apns.requests).toHaveLength(1);
    expect(apns.requests[0]).toMatchObject({
      destination: {
        platform: "apns",
        environment: "production",
        token: APNS_TOKEN,
      },
      data: {
        registration: registration.registrationId,
        encoding: "aes128gcm",
        body: raw.toString("base64url"),
      },
      wake: { registration: registration.registrationId },
      ttlSeconds: 3600,
      urgency: "high",
    });
    if (first.kind !== "forwarded") throw new Error(first.kind);
    // The repeat is answered as the same message.
    expect(await relay.deliver(registration.token, push)).toEqual({
      kind: "duplicate",
      deliveryId: first.deliveryId,
    });
    expect(apns.requests).toHaveLength(1);
    const other = sourcePush();
    expect((await relay.deliver(registration.token, other.push)).kind).toBe(
      "forwarded",
    );
    expect(apns.requests).toHaveLength(2);
  });

  test("a repeat after the de-duplication window is forwarded again", async () => {
    const fcm = fakeSender();
    const relay = relayUnit({ fcm: fcm.sender });
    const registration = await relay.register("fcm");
    const { push } = sourcePush();
    await relay.deliver(registration.token, push);
    relay.clock.advance(DELIVERY_DEDUPE_WINDOW_MS);
    expect((await relay.deliver(registration.token, push)).kind).toBe(
      "forwarded",
    );
    expect(fcm.requests.map((request) => request.destination)).toEqual([
      { platform: "fcm", token: FCM_TOKEN },
      { platform: "fcm", token: FCM_TOKEN },
    ]);
  });

  test("de-duplicates per destination: the same digest at another registration is sent", async () => {
    const apns = fakeSender();
    const relay = relayUnit({ apns: apns.sender });
    const phone = await relay.register("apns", "device-phone");
    const tablet = await relay.register("apns", "device-tablet");
    const { push } = sourcePush();
    expect((await relay.deliver(phone.token, push)).kind).toBe("forwarded");
    expect((await relay.deliver(tablet.token, push)).kind).toBe("forwarded");
    expect(apns.requests.map((request) => request.data.registration)).toEqual([
      phone.registrationId,
      tablet.registrationId,
    ]);
  });

  test("a repeat while the first forward is in flight asks the source to retry", async () => {
    const apns = fakeSender();
    const relay = relayUnit({ apns: apns.sender });
    const registration = await relay.register("apns");
    const held = Promise.withResolvers<SendOutcome>();
    apns.next(held.promise);
    const { push } = sourcePush();
    const first = relay.deliver(registration.token, push);
    await Bun.sleep(0);
    expect(await relay.deliver(registration.token, push)).toEqual({
      kind: "in_flight",
      retryAfterSeconds: 5,
    });
    held.resolve({ kind: "sent", wake: false });
    expect((await first).kind).toBe("forwarded");
    expect((await relay.deliver(registration.token, push)).kind).toBe(
      "duplicate",
    );
    expect(apns.requests).toHaveLength(1);
  });

  test("a failed forward releases its claim, so the source's retry is sent", async () => {
    const fcm = fakeSender();
    const relay = relayUnit({ fcm: fcm.sender });
    const registration = await relay.register("fcm");
    fcm.next({
      kind: "failed",
      code: "UNAVAILABLE",
      status: 503,
      retryAfterMs: 7000,
    });
    const { push } = sourcePush();
    expect(await relay.deliver(registration.token, push)).toEqual({
      kind: "failed",
      retryAfterSeconds: 7,
    });
    expect((await relay.deliver(registration.token, push)).kind).toBe(
      "forwarded",
    );
    expect(fcm.requests).toHaveLength(2);
    expect(relay.lines.join("")).toContain('"code":"UNAVAILABLE"');
  });

  test("an unexpected error releases the claim and reaches the caller", async () => {
    const apns = fakeSender();
    const relay = relayUnit({ apns: apns.sender });
    const registration = await relay.register("apns");
    apns.next(new Error("connection reset"));
    const { push } = sourcePush();
    await expect(relay.deliver(registration.token, push)).rejects.toThrow(
      "connection reset",
    );
    expect((await relay.deliver(registration.token, push)).kind).toBe(
      "forwarded",
    );
  });

  test("a token the platform rejects revokes the registration", async () => {
    const apns = fakeSender();
    const relay = relayUnit({ apns: apns.sender });
    const registration = await relay.register("apns");
    apns.next({ kind: "destination_invalid", code: "Unregistered" });
    expect(
      (await relay.deliver(registration.token, sourcePush().push)).kind,
    ).toBe("destination_invalid");
    expect(await relay.deliver(registration.token, sourcePush().push)).toEqual({
      kind: "revoked",
    });
    expect(apns.requests).toHaveLength(1);
  });

  test("pushes without payload are forwarded each time as wake-ups", async () => {
    const fcm = fakeSender();
    const relay = relayUnit({ fcm: fcm.sender });
    const registration = await relay.register("fcm");
    const empty = {
      body: "",
      bodyBytes: 0,
      ttlSeconds: 60,
      urgency: "normal" as const,
    };
    expect((await relay.deliver(registration.token, empty)).kind).toBe(
      "forwarded",
    );
    expect((await relay.deliver(registration.token, empty)).kind).toBe(
      "forwarded",
    );
    expect(fcm.requests.map((request) => request.data)).toEqual([
      { registration: registration.registrationId },
      { registration: registration.registrationId },
    ]);
    expect(relay.store.calls.some((call) => call.method === "claim")).toBe(
      false,
    );
  });

  test("an unknown endpoint and a platform this relay cannot send to", async () => {
    const relay = relayUnit({}, ["apns"]);
    const registration = await relay.register("apns");
    expect(await relay.deliver("A".repeat(43), sourcePush().push)).toEqual({
      kind: "unknown_endpoint",
    });
    expect(await relay.deliver(registration.token, sourcePush().push)).toEqual({
      kind: "failed",
      retryAfterSeconds: 30,
    });
    expect(relay.lines.join("")).toContain('"code":"platform_unavailable"');
  });

  test("no write call and no log line carries the payload or its encryption parameters", async () => {
    const apns = fakeSender();
    const relay = relayUnit({ apns: apns.sender });
    const registration = await relay.register("apns");
    const { raw, push } = sourcePush(1024);
    const legacy = {
      ...push,
      encoding: "aesgcm" as const,
      cryptoKey: "dh=BAcryptoKeyPublicValueForTheLegacyEncodingOnly",
      encryption: "salt=legacySaltValueForTheTest",
    };
    apns.next({ kind: "failed", code: "unknown", status: 500 });
    await relay.deliver(registration.token, legacy);
    await relay.deliver(registration.token, legacy);
    await relay.deliver(registration.token, legacy);
    apns.next({ kind: "destination_invalid", code: "BadDeviceToken" });
    await relay.deliver(registration.token, push);
    // Failed, sent, (duplicate, not sent), rejected token.
    expect(apns.requests).toHaveLength(3);
    expect(apns.requests[0]?.data.cryptoKey).toBe(legacy.cryptoKey);
    const written = JSON.stringify(
      relay.store.calls.filter((call) => writes.has(call.method)),
    );
    expect(written).toContain("claim");
    const logs = relay.lines.join("");
    for (const form of payloadForms(raw, [
      legacy.cryptoKey,
      legacy.encryption,
    ])) {
      expect(written).not.toContain(form);
      expect(logs).not.toContain(form);
    }
  });
});
