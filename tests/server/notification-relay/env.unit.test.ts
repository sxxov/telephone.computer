import { Env } from "@server/notification-relay/env";
import { type } from "arktype";
import { describe, expect, test } from "bun:test";
import {
  apnsKey,
  capabilityKeys,
  serviceAccount,
} from "../../support/relay-keys";

const keys = capabilityKeys();
const required = {
  PORT: "0",
  PRIVATE_PORT: "0",
  SHUTDOWN_GRACE_MS: "1000",
  PUBLIC_ORIGIN: "https://relay.example.test",
  REGISTRATION_DB_URL: "file:relay-test.sqlite",
  PUSH_CAPABILITY_PUBLIC_KEY: keys.publicKey,
};
const apns = {
  APNS_TEAM_ID: "TEAM123456",
  APNS_KEY_ID: "KEY1234567",
  APNS_PRIVATE_KEY: apnsKey().privateKey,
  APNS_TOPIC: "computer.telephone.messenger",
};

describe("relay environment", () => {
  test("needs no platform credentials and applies the private listener default", () => {
    expect(Env(required)).toEqual({
      PORT: 0,
      PRIVATE_PORT: 0,
      PRIVATE_HOST: "127.0.0.1",
      SHUTDOWN_GRACE_MS: 1000,
      PUBLIC_ORIGIN: "https://relay.example.test",
      REGISTRATION_DB_URL: "file:relay-test.sqlite",
      PUSH_CAPABILITY_PUBLIC_KEY: keys.publicKey,
    });
  });

  test("takes all four APNs values or none", () => {
    expect(Env({ ...required, ...apns })).toMatchObject(apns);
    for (const key of Object.keys(apns)) {
      const partial: Record<string, string> = { ...required, ...apns };
      delete partial[key];
      expect(Env(partial)).toBeInstanceOf(type.errors);
    }
    expect(Env({ ...required, ...apns, APNS_TEAM_ID: "short" })).toBeInstanceOf(
      type.errors,
    );
  });

  test("parses the FCM service account JSON and refuses one that is not a service account", () => {
    const { account } = serviceAccount("https://oauth2.googleapis.com/token");
    const parsed = Env({
      ...required,
      FCM_SERVICE_ACCOUNT: JSON.stringify({ ...account, client_id: "1" }),
    });
    if (parsed instanceof type.errors) throw new Error(parsed.summary);
    expect(parsed.FCM_SERVICE_ACCOUNT).toMatchObject(account);
    for (const value of [
      "{",
      JSON.stringify({ ...account, type: "authorized_user" }),
      JSON.stringify({ ...account, token_uri: "ftp://example.test/token" }),
    ])
      expect(Env({ ...required, FCM_SERVICE_ACCOUNT: value })).toBeInstanceOf(
        type.errors,
      );
  });

  test("requires an HTTPS origin without a path for push endpoints", () => {
    for (const origin of [
      "http://relay.example.test",
      "https://relay.example.test/base",
      "https://user:pass@relay.example.test",
    ])
      expect(Env({ ...required, PUBLIC_ORIGIN: origin })).toBeInstanceOf(
        type.errors,
      );
  });
});
