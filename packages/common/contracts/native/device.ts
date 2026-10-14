import { type } from "arktype";

// Platform calls (target §10): Swift and Kotlin answer them without the Go
// runtime, so they name no connection.

export const ReadDeviceSecurityRequest = type({ "+": "reject" });
export type ReadDeviceSecurityRequest = typeof ReadDeviceSecurityRequest.infer;

/**
 * Whether the phone has a passcode (iOS device-owner authentication) or a
 * secure screen lock (Android `KeyguardManager.isDeviceSecure`). Without one
 * the OS protection of the chats stored on it is only nominal (C102).
 */
export const ReadDeviceSecurityResponse = type({ passcodeSet: "boolean" });
export type ReadDeviceSecurityResponse =
  typeof ReadDeviceSecurityResponse.infer;
