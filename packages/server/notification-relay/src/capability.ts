import {
  PUSH_CAPABILITY_DOMAIN,
  PUSH_DEVICE_REVOCATION_DOMAIN,
  PUSH_DOORBELL_DOMAIN,
  PushCapability,
  PushCapabilityClaims,
  PushDoorbellClaims,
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
 * Reads claims the API signed over `${domain}.<claims>` with its Ed25519 key:
 * the signed JSON, or null when the bearer token is absent, malformed or not
 * signed for the domain. The relay holds only the public key: it can check,
 * never mint, and it never sees a session.
 */
function createClaimsReader(
  publicKeyBase64: string,
  domain: string,
): (authorization: string | undefined) => unknown {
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
      Buffer.from(`${domain}.${claims}`),
      key,
      Buffer.from(signature, "base64url"),
    );
    // The API signed these bytes, so they are its JSON.
    return signed
      ? JSON.parse(Buffer.from(claims, "base64url").toString("utf8"))
      : null;
  };
}

function createClaimsVerifier(
  publicKeyBase64: string,
  clock: Clock,
  domain: string,
): VerifyCapability {
  const read = createClaimsReader(publicKeyBase64, domain);
  return (authorization) => {
    const claims = read(authorization);
    if (claims === null) return null;
    const parsed = PushCapabilityClaims(claims);
    if (parsed instanceof type.errors || parsed.expiresAt <= clock.now())
      return null;
    return { userId: parsed.userId, deviceId: parsed.deviceId };
  };
}

/** Checks the push capability the API minted for a signed-in device, before a registration is created. */
export function createCapabilityVerifier(
  publicKeyBase64: string,
  clock: Clock,
): VerifyCapability {
  return createClaimsVerifier(publicKeyBase64, clock, PUSH_CAPABILITY_DOMAIN);
}

/** Checks the API's word that it revoked a device (M4b); a push capability is never one. */
export function createRevocationVerifier(
  publicKeyBase64: string,
  clock: Clock,
): VerifyCapability {
  return createClaimsVerifier(
    publicKeyBase64,
    clock,
    PUSH_DEVICE_REVOCATION_DOMAIN,
  );
}

/**
 * Checks the API's word that a user's change feed moved (M4d); neither a push
 * capability nor a device revocation is one. Returns the user's id.
 */
export function createDoorbellVerifier(
  publicKeyBase64: string,
  clock: Clock,
): (authorization: string | undefined) => string | null {
  const read = createClaimsReader(publicKeyBase64, PUSH_DOORBELL_DOMAIN);
  return (authorization) => {
    const claims = read(authorization);
    if (claims === null) return null;
    const parsed = PushDoorbellClaims(claims);
    if (parsed instanceof type.errors || parsed.expiresAt <= clock.now())
      return null;
    return parsed.userId;
  };
}
