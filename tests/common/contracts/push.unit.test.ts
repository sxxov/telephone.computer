import {
  CreatePushRegistration,
  PushCapabilityResult,
  PushData,
  PushDestination,
  PushRegistrationChanged,
  PushRegistrationCreated,
} from "@common/contracts/http/push";
import {
  APNS_TOKEN_MAX_LENGTH,
  FCM_TOKEN_MAX_LENGTH,
} from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";

describe("push contracts", () => {
  test("destinations take a hex APNs token with its environment or an FCM token", () => {
    const valid = [
      { platform: "apns", environment: "production", token: "ab".repeat(32) },
      { platform: "apns", environment: "sandbox", token: "0f".repeat(100) },
      { platform: "fcm", token: "dXk:APA91b_token-value" },
    ] as const;
    for (const destination of valid)
      expect(PushDestination(destination)).toEqual(destination);
    const invalid = [
      { platform: "apns", environment: "production", token: "AB".repeat(32) },
      { platform: "apns", environment: "production", token: "abc" },
      { platform: "apns", token: "ab".repeat(32) },
      {
        platform: "apns",
        environment: "production",
        token: "ab".repeat(APNS_TOKEN_MAX_LENGTH),
      },
      { platform: "fcm", token: "" },
      { platform: "fcm", token: "token with spaces" },
      { platform: "fcm", token: "a".repeat(FCM_TOKEN_MAX_LENGTH + 1) },
      { platform: "fcm", token: "token", environment: "production" },
      { platform: "web", token: "token" },
    ];
    for (const destination of invalid)
      expect(PushDestination(destination)).toBeInstanceOf(type.errors);
  });

  test("registration requests are closed and name a source network", () => {
    const destination = { platform: "fcm", token: "token" } as const;
    expect(
      CreatePushRegistration({ network: "whatsapp", destination }),
    ).toEqual({ network: "whatsapp", destination });
    for (const input of [
      { network: "telegram", destination },
      { network: "whatsapp", destination, extra: true },
      { network: "whatsapp" },
    ])
      expect(CreatePushRegistration(input)).toBeInstanceOf(type.errors);
  });

  test("responses accept additions and report unknown kinds as unsupported", () => {
    const registered = {
      kind: "registered",
      registrationId: "0192f3a4-0000-7000-8000-000000000000",
      endpoint: "https://relay.example.test/push/token",
      manageToken: "A".repeat(43),
    };
    expect(
      parseResponse(PushRegistrationCreated, { ...registered, later: 1 }),
    ).toMatchObject(registered);
    expect(parseResponse(PushRegistrationChanged, { kind: "paused" })).toEqual({
      kind: "unsupported",
    });
    expect(
      parseResponse(PushCapabilityResult, {
        kind: "issued",
        capability: "claims.signature",
        expiresAt: 1,
      }),
    ).toEqual({ kind: "issued", capability: "claims.signature", expiresAt: 1 });
  });

  test("push data is strings only, so it fits FCM data messages", () => {
    const data = {
      registration: "registration-1",
      encoding: "aes128gcm" as const,
      body: "ciphertext_base64url-",
    };
    expect(PushData(data)).toEqual(data);
    expect(PushData({ registration: "registration-1" })).toEqual({
      registration: "registration-1",
    });
    expect(PushData({ ...data, body: "not base64url!" })).toBeInstanceOf(
      type.errors,
    );
    expect(PushData({ ...data, encoding: "gzip" })).toBeInstanceOf(type.errors);
  });
});
