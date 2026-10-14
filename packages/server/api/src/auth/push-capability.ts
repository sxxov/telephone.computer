import {
  PUSH_CAPABILITY_DOMAIN,
  PUSH_DEVICE_REVOCATION_DOMAIN,
  PushCapabilityClaims,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { createPrivateKey, sign } from "node:crypto";

/**
 * Signs expiring claims naming one of a user's devices with the API's
 * Ed25519 key, over `${domain}.<claims>`. The notification relay checks them
 * with the public key; it holds no API secret.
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
  return (userId: string, deviceId: string) => {
    const expiresAt = clock.now() + ttlMs;
    const claims = Buffer.from(
      JSON.stringify(
        PushCapabilityClaims.assert({ userId, deviceId, expiresAt }),
      ),
    ).toString("base64url");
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
  return createClaimsSigner(
    privateKeyBase64,
    clock,
    ttlMs,
    PUSH_CAPABILITY_DOMAIN,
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
  return createClaimsSigner(
    privateKeyBase64,
    clock,
    ttlMs,
    PUSH_DEVICE_REVOCATION_DOMAIN,
  );
}
