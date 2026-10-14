import { type } from "arktype";

// Platform calls (target §10): Swift and Kotlin answer them without the Go
// runtime, so they name no connection.

/** The request of a platform call that takes no input. */
export const EmptyPlatformRequest = type({ "+": "reject" });
export type EmptyPlatformRequest = typeof EmptyPlatformRequest.infer;

/**
 * Whether the phone has a passcode (iOS device-owner authentication) or a
 * secure screen lock (Android `KeyguardManager.isDeviceSecure`). Without one
 * the OS protection of the chats stored on it is only nominal (C102).
 */
export const ReadDeviceSecurityResponse = type({ passcodeSet: "boolean" });
export type ReadDeviceSecurityResponse =
  typeof ReadDeviceSecurityResponse.infer;

/**
 * The absolute directory the app's local database lives in, made ready by the
 * platform: on iOS one excluded from backup and readable after the first
 * unlock. `null` keeps expo-sqlite's default directory, which Android's backup
 * rules already exclude (C102).
 */
export const PrepareLocalDatabaseDirectoryResponse = type({
  directory: "/^\\/./ | null",
});
export type PrepareLocalDatabaseDirectoryResponse =
  typeof PrepareLocalDatabaseDirectoryResponse.infer;
