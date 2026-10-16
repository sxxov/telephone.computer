import { type } from "arktype";
import {
  APNS_TOKEN_MAX_LENGTH,
  FCM_TOKEN_MAX_LENGTH,
  PUSH_CAPABILITY_MAX_LENGTH,
} from "../limits";
import { OpaqueId, SourceNetwork } from "../source";
import { Unauthenticated } from "./errors";

/**
 * A push capability is `<claims>.<signature>`, both base64url: the API signs
 * `${PUSH_CAPABILITY_DOMAIN}.<claims>` with its Ed25519 key for a signed-in
 * device, and the notification relay verifies it with the public key.
 */
export const PUSH_CAPABILITY_DOMAIN = "push_capability.v1";

export const PushCapabilityClaims = type({
  "+": "reject",
  userId: OpaqueId,
  deviceId: OpaqueId,
  expiresAt: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
});
export type PushCapabilityClaims = typeof PushCapabilityClaims.infer;

export const PushCapability = type("string > 0")
  .atMostLength(PUSH_CAPABILITY_MAX_LENGTH)
  .matching(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

/**
 * A device revocation is signed like a push capability, over
 * `${PUSH_DEVICE_REVOCATION_DOMAIN}.<claims>` with the same claims: the API's
 * word that it revoked the device (P3-14), so the relay revokes every
 * registration the device made (M4b). The relay never mints one.
 */
export const PUSH_DEVICE_REVOCATION_DOMAIN = "push_device_revocation.v1";

/**
 * The feed doorbell is signed over `${PUSH_DOORBELL_DOMAIN}.<claims>` and names
 * only a user: the API's word that the user's change feed moved (M4d, C120),
 * so the relay sends every device of the user a payload-free wake-up. The
 * relay never mints one.
 */
export const PUSH_DOORBELL_DOMAIN = "push_doorbell.v1";

export const PushDoorbellClaims = type({
  "+": "reject",
  userId: OpaqueId,
  expiresAt: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
});
export type PushDoorbellClaims = typeof PushDoorbellClaims.infer;

/** `POST /v2/devices/push-capability` on the API. */
export const PushCapabilityResult = type({
  "+": "reject",
  kind: "'issued'",
  capability: PushCapability,
  expiresAt: "number.integer >= 0",
})
  .or({ "+": "reject", kind: "'device_required'" })
  .or(Unauthenticated);
export type PushCapabilityResult = typeof PushCapabilityResult.infer;

/** Where the relay forwards a registration's pushes: one device's APNs or FCM token. */
export const PushDestination = type({
  "+": "reject",
  platform: "'apns'",
  // Development builds get sandbox tokens; TestFlight and App Store builds get production ones.
  environment: "'production' | 'sandbox'",
  token: type("string")
    .atMostLength(APNS_TOKEN_MAX_LENGTH)
    .matching(/^(?:[0-9a-f]{2}){16,}$/),
}).or({
  "+": "reject",
  platform: "'fcm'",
  token: type("string > 0")
    .atMostLength(FCM_TOKEN_MAX_LENGTH)
    .matching(/^[A-Za-z0-9_:-]+$/),
});
export type PushDestination = typeof PushDestination.infer;

/** `POST /v2/registrations` on the relay, with `Authorization: Bearer <push capability>`. */
export const CreatePushRegistration = type({
  "+": "reject",
  network: SourceNetwork,
  destination: PushDestination,
});
export type CreatePushRegistration = typeof CreatePushRegistration.infer;

/** `PUT /v2/registrations/{id}` on the relay, with `Authorization: Bearer <manage token>`. */
export const RotatePushRegistration = type({
  "+": "reject",
  destination: PushDestination,
});
export type RotatePushRegistration = typeof RotatePushRegistration.infer;

const PlatformUnavailable = type({
  "+": "reject",
  kind: "'platform_unavailable'",
});

export const PushRegistrationCreated = type({
  "+": "reject",
  kind: "'registered'",
  registrationId: OpaqueId,
  // The web push endpoint the device registers with the source; its path is a secret.
  endpoint: "string.url",
  // Authenticates this registration's rotate and revoke; the relay keeps only its digest.
  manageToken: /^[A-Za-z0-9_-]{43}$/,
})
  .or(PlatformUnavailable)
  .or(Unauthenticated);
export type PushRegistrationCreated = typeof PushRegistrationCreated.infer;

export const PushRegistrationChanged = type({
  "+": "reject",
  kind: "'rotated'",
})
  .or({ "+": "reject", kind: "'revoked'" })
  // The relay revoked it, for example after APNs or FCM rejected its token: register again.
  .or({ "+": "reject", kind: "'registration_revoked'" })
  .or(PlatformUnavailable)
  .or(Unauthenticated);
export type PushRegistrationChanged = typeof PushRegistrationChanged.infer;

/** `DELETE /v2/devices/{deviceId}` on the relay, with `Authorization: Bearer <device revocation>`. */
export const DeviceRegistrationsRevoked = type({
  "+": "reject",
  kind: "'device_revoked'",
  // How many of the device's registrations this call revoked; a repeat revokes none.
  registrations: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
}).or(Unauthenticated);
export type DeviceRegistrationsRevoked =
  typeof DeviceRegistrationsRevoked.infer;

/**
 * `POST /v2/doorbells` on the relay, with `Authorization: Bearer <doorbell>` and
 * no body: the user's devices were sent a doorbell. Best effort, so the answer
 * only counts: `devices` the platform accepted a doorbell for, `failed` ones it
 * refused or did not answer. Nothing is retried, because the change feed, not
 * the doorbell, is the source of truth.
 */
const DoorbellCount = type("number.integer >= 0").atMost(
  Number.MAX_SAFE_INTEGER,
);
export const DoorbellRung = type({
  "+": "reject",
  kind: "'rung'",
  devices: DoorbellCount,
  failed: DoorbellCount,
}).or(Unauthenticated);
export type DoorbellRung = typeof DoorbellRung.infer;

/**
 * The FCM data of a doorbell, as the device's messaging service sees it: a
 * type and nothing else, so it carries no id and no content. A source push
 * never has a `type` key.
 */
export const DoorbellData = type({ "+": "reject", type: "'feed'" });
export type DoorbellData = typeof DoorbellData.infer;

export const InvalidPushRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidPushRequest = typeof InvalidPushRequest.infer;

/**
 * What the relay sends a device for one source push: APNs custom keys or FCM
 * data, all strings as FCM requires. `body` is the source's ciphertext,
 * base64url; only the device holds the key. Without `body` the push is a
 * wake-up: the source's payload did not fit, and the device fetches from the
 * source itself.
 */
export const PushData = type({
  registration: OpaqueId,
  "encoding?": "'aes128gcm' | 'aesgcm'",
  "body?": /^[A-Za-z0-9_-]+$/,
  // The legacy aesgcm encoding's Crypto-Key and Encryption header values: public key and salt.
  "cryptoKey?": "string > 0",
  "encryption?": "string > 0",
});
export type PushData = typeof PushData.infer;
