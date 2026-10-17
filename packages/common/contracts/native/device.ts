import { type } from "arktype";
import { FCM_TOKEN_MAX_LENGTH } from "../limits";
import { ChatKey } from "../primitives";
import { OpaqueId, SourceNetwork } from "../source";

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

/**
 * This installation's FCM registration token, or null where the build has no
 * Firebase configuration (iOS, and Android builds without
 * `google-services.json`) or Google Play services gave none.
 */
export const ReadPushTokenResponse = type({
  token: type("string > 0")
    .atMostLength(FCM_TOKEN_MAX_LENGTH)
    .matching(/^[A-Za-z0-9_:-]+$/)
    .or("null"),
});
export type ReadPushTokenResponse = typeof ReadPushTokenResponse.infer;

/**
 * Tells the native push receiver which source network a relay registration
 * serves, so a push naming it wakes that network's connector (plan064 M0).
 * The first registration of a connection also arms its notification cursor.
 */
export const SetPushRegistrationRequest = type({
  "+": "reject",
  network: SourceNetwork,
  registrationId: OpaqueId,
});
export type SetPushRegistrationRequest =
  typeof SetPushRegistrationRequest.infer;

/** Whether a push notification pass can run: false while the connector is closed. */
export const SetPushRegistrationResponse = type({ armed: "boolean" });
export type SetPushRegistrationResponse =
  typeof SetPushRegistrationResponse.infer;

/**
 * Forgets the relay registrations that serve a network, after its account was
 * unlinked (M10): a push naming one wakes nothing, and the network no longer
 * counts as one this phone holds a registration for. Answers how many it
 * removed. Android only: iOS keeps no such record until its push lands.
 */
export const ClearPushRegistrationRequest = type({
  "+": "reject",
  network: SourceNetwork,
});
export type ClearPushRegistrationRequest =
  typeof ClearPushRegistrationRequest.infer;

export const ClearPushRegistrationResponse = type({
  cleared: type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER),
});
export type ClearPushRegistrationResponse =
  typeof ClearPushRegistrationResponse.infer;

/**
 * The app shows one chat (`focused`), or stopped showing it (M4b). While the
 * app is on screen, that chat gets no notification and opening it clears its
 * own. Leaving a chat clears the focus only if it is still that chat.
 */
export const SetNotificationFocusRequest = type({
  "+": "reject",
  chatKey: ChatKey,
  focused: "boolean",
});
export type SetNotificationFocusRequest =
  typeof SetNotificationFocusRequest.infer;

/** The chat the native side now treats as on screen, if any. */
export const SetNotificationFocusResponse = type({
  chatKey: ChatKey.or("null"),
});
export type SetNotificationFocusResponse =
  typeof SetNotificationFocusResponse.infer;

/**
 * This phone's notification setting (C61): `previews` shows each message's
 * sender and text, the default; off, a notification says only how many
 * messages came. The OS lock screen setting applies on top of it.
 */
export const NotificationSettings = type({ previews: "boolean" });
export type NotificationSettings = typeof NotificationSettings.infer;

export const SetNotificationSettingsRequest = type({
  "+": "reject",
  previews: "boolean",
});
export type SetNotificationSettingsRequest =
  typeof SetNotificationSettingsRequest.infer;

/**
 * What the system says about showing notifications from this app (C132), as
 * iOS's `UNAuthorizationStatus` names it. `not_determined`: the app has never
 * asked, so the system still shows its own prompt, and iOS lists the app's
 * Notifications in Settings only after that prompt was shown. `denied`: the
 * person said no, and only the system's Settings change it. `granted`,
 * `provisional` and `ephemeral` all show notifications. Android cannot say
 * more without an activity, and the app asks there through
 * PermissionsAndroid: Kotlin answers `granted` or `denied`.
 */
export const NotificationAuthorization = type({
  status:
    "'not_determined' | 'denied' | 'granted' | 'provisional' | 'ephemeral'",
});
export type NotificationAuthorization = typeof NotificationAuthorization.infer;

/**
 * The app went to the background (M4b): when the network's sync service has
 * work due within the background budget, a background job drains it, so a
 * window still waiting reaches its group without the app open.
 */
export const ScheduleBackgroundSyncRequest = type({
  "+": "reject",
  network: SourceNetwork,
});
export type ScheduleBackgroundSyncRequest =
  typeof ScheduleBackgroundSyncRequest.infer;

/** Whether a background job was scheduled: false when nothing waits. */
export const ScheduleBackgroundSyncResponse = type({ scheduled: "boolean" });
export type ScheduleBackgroundSyncResponse =
  typeof ScheduleBackgroundSyncResponse.infer;
