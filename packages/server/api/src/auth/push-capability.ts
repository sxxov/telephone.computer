import {
  PUSH_CAPABILITY_DOMAIN,
  PushCapabilityClaims,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { createPrivateKey, sign } from "node:crypto";

/**
 * Mints push capabilities: Ed25519-signed, expiring claims naming a signed-in
 * user's device, which the notification relay checks with the public key
 * before it creates a push registration. The relay holds no API secret.
 */
export function createPushCapabilityMinter(
  privateKeyBase64: string,
  clock: Clock,
  ttlMs: number,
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
      Buffer.from(`${PUSH_CAPABILITY_DOMAIN}.${claims}`),
      key,
    ).toString("base64url");
    return { capability: `${claims}.${signature}`, expiresAt };
  };
}
