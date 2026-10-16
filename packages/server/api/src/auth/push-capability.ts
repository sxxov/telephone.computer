import {
  PUSH_CAPABILITY_DOMAIN,
  PUSH_DEVICE_REVOCATION_DOMAIN,
  PUSH_DOORBELL_DOMAIN,
  PushCapabilityClaims,
  PushDoorbellClaims,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { createPrivateKey, sign } from "node:crypto";

/**
 * Signs expiring claims with the API's Ed25519 key, over `${domain}.<claims>`.
 * The notification relay checks them with the public key; it holds no API
 * secret. `claimsOf` builds the validated claims for the expiry.
 */
function createClaimsSigner(
  privateKeyBase64: string,
  clock: Clock,
  ttlMs: number,
  domain: string,
) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0)
    throw new RangeError("Push capability TTL must be a positive integer");
  const key = createPrivateKey({
    key: Buffer.from(privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  if (key.asymmetricKeyType !== "ed25519")
    throw new AppError("push_capability_key_invalid", {});
  return (claimsOf: (expiresAt: number) => object) => {
    const expiresAt = clock.now() + ttlMs;
    const claims = Buffer.from(JSON.stringify(claimsOf(expiresAt))).toString(
      "base64url",
    );
    const signature = sign(
      null,
      Buffer.from(`${domain}.${claims}`),
      key,
    ).toString("base64url");
    return { capability: `${claims}.${signature}`, expiresAt };
  };
}

/**
 * Mints push capabilities for a signed-in user's device, which the relay
 * checks before it creates a push registration.
 */
export function createPushCapabilityMinter(
  privateKeyBase64: string,
  clock: Clock,
  ttlMs: number,
) {
  const sign = createClaimsSigner(
    privateKeyBase64,
    clock,
    ttlMs,
    PUSH_CAPABILITY_DOMAIN,
  );
  return (userId: string, deviceId: string) =>
    sign((expiresAt) =>
      PushCapabilityClaims.assert({ userId, deviceId, expiresAt }),
    );
}

/**
 * Mints the API's word that it revoked a device (M4b), which makes the relay
 * revoke every registration the device made.
 */
export function createDeviceRevocationMinter(
  privateKeyBase64: string,
  clock: Clock,
  ttlMs: number,
) {
  const sign = createClaimsSigner(
    privateKeyBase64,
    clock,
    ttlMs,
    PUSH_DEVICE_REVOCATION_DOMAIN,
  );
  return (userId: string, deviceId: string) =>
    sign((expiresAt) =>
      PushCapabilityClaims.assert({ userId, deviceId, expiresAt }),
    );
}

/**
 * Mints the API's word that a user's change feed moved (M4d, C120), which
 * makes the relay send the user's devices a payload-free doorbell.
 */
export function createFeedDoorbellMinter(
  privateKeyBase64: string,
  clock: Clock,
  ttlMs: number,
) {
  const sign = createClaimsSigner(
    privateKeyBase64,
    clock,
    ttlMs,
    PUSH_DOORBELL_DOMAIN,
  );
  return (userId: string) =>
    sign((expiresAt) => PushDoorbellClaims.assert({ userId, expiresAt }));
}
