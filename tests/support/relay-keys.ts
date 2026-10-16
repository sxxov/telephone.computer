import {
  createDeviceRevocationMinter,
  createFeedDoorbellMinter,
  createPushCapabilityMinter,
} from "@server/api/auth/push-capability";
import type { Clock } from "@server/common/platform/clock";
import { generateKeyPairSync } from "node:crypto";

/** The API's push capability key pair, as base64 DER for the two Env schemas. */
export function capabilityKeys() {
  const pair = generateKeyPairSync("ed25519");
  return {
    signingKey: pair.privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64"),
    publicKey: pair.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
  };
}

/** Mints capabilities with the API's own minter, as `POST /v2/devices/push-capability` does. */
export function capabilityMinter(
  signingKey: string,
  clock: Clock,
  ttlMs = 600_000,
) {
  const mint = createPushCapabilityMinter(signingKey, clock, ttlMs);
  return (userId: string, deviceId: string) =>
    `Bearer ${mint(userId, deviceId).capability}`;
}

/** Mints device revocations with the API's own minter, as its push revocation sweep does (M4b). */
export function revocationMinter(
  signingKey: string,
  clock: Clock,
  ttlMs = 600_000,
) {
  const mint = createDeviceRevocationMinter(signingKey, clock, ttlMs);
  return (userId: string, deviceId: string) =>
    `Bearer ${mint(userId, deviceId).capability}`;
}

/** Mints feed doorbells with the API's own minter, as its doorbell sweep does (M4d). */
export function doorbellMinter(
  signingKey: string,
  clock: Clock,
  ttlMs = 600_000,
) {
  const mint = createFeedDoorbellMinter(signingKey, clock, ttlMs);
  return (userId: string) => `Bearer ${mint(userId).capability}`;
}

/** An APNs .p8-style P-256 key: base64 PKCS#8 DER, and its PEM public key to check provider tokens. */
export function apnsKey(): { privateKey: string; publicKey: string } {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    privateKey: pair.privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64"),
    publicKey: pair.publicKey
      .export({ format: "pem", type: "spki" })
      .toString(),
  };
}

/** A Google service account for the fake token endpoint at `tokenUri`. */
export function serviceAccount(tokenUri: string) {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    account: {
      type: "service_account" as const,
      project_id: "relay-test-project",
      client_email: "sender@relay-test-project.iam.gserviceaccount.com",
      private_key: pair.privateKey
        .export({ format: "pem", type: "pkcs8" })
        .toString(),
      token_uri: tokenUri,
    },
    publicKey: pair.publicKey
      .export({ format: "pem", type: "spki" })
      .toString(),
  };
}
