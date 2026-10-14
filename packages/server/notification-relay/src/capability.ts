import {
  PUSH_CAPABILITY_DOMAIN,
  PushCapability,
  PushCapabilityClaims,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { type } from "arktype";
import { createPublicKey, verify } from "node:crypto";
import { bearer } from "./tokens";

type CapabilityHolder = { userId: string; deviceId: string };
export type VerifyCapability = (
  authorization: string | undefined,
) => CapabilityHolder | null;

/**
 * Checks the push capability the API minted for a signed-in device. The relay
 * holds only the API's Ed25519 public key: it can check capabilities, never
 * mint them, and it never sees a session.
 */
export function createCapabilityVerifier(
  publicKeyBase64: string,
  clock: Clock,
): VerifyCapability {
  const key = createPublicKey({
    key: Buffer.from(publicKeyBase64, "base64"),
    format: "der",
    type: "spki",
  });
  if (key.asymmetricKeyType !== "ed25519")
    throw new AppError("push_capability_key_invalid", {});
  return (authorization) => {
    const token = bearer(authorization);
    if (token === undefined || !PushCapability.allows(token)) return null;
    const [claims = "", signature = ""] = token.split(".");
    const signed = verify(
      null,
      Buffer.from(`${PUSH_CAPABILITY_DOMAIN}.${claims}`),
      key,
      Buffer.from(signature, "base64url"),
    );
    if (!signed) return null;
    // The API signed these bytes, so they are its JSON.
    const parsed = PushCapabilityClaims(
      JSON.parse(Buffer.from(claims, "base64url").toString("utf8")),
    );
    if (parsed instanceof type.errors || parsed.expiresAt <= clock.now())
      return null;
    return { userId: parsed.userId, deviceId: parsed.deviceId };
  };
}
