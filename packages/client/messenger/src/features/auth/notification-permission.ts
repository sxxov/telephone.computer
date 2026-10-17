// The first run's "Get a Nudge" step asks the system for permission to show
// notifications (FTUE09): the system's own prompt on both platforms, never a
// stand-in for it (C132). What each platform can answer is read here; the
// platform calls are passed in, so unit tests pass fakes.

import type { NotificationAuthorization } from "@common/contracts/native/device";

/**
 * How the question ended. `granted`: notifications are allowed. `denied`: the
 * person just said no at the system's prompt. `blocked`: the system will not
 * show its prompt, because it was answered before (iOS) or the person chose
 * never to be asked again (Android), so only the system's settings can turn
 * notifications on.
 */
export type PermissionResult = "granted" | "denied" | "blocked";

/**
 * What iOS says about the permission (`UNAuthorizationStatus`): `not_determined`
 * until the app asks, when the system still shows its prompt.
 */
export type NotificationStatus = NotificationAuthorization["status"];

/** Whether the status lets the app show notifications: allowed, provisionally or for a short time. */
export function notificationsAllowed(status: NotificationStatus): boolean {
  return (
    status === "granted" || status === "provisional" || status === "ephemeral"
  );
}

/** The platform's permission API, as much as the step uses. */
export interface PermissionPlatform {
  readonly os: string;
  /** Android's API level; unused elsewhere. */
  readonly version: number | string;
  /** iOS: what the system holds now, without asking. */
  readIos(): Promise<NotificationStatus>;
  /** iOS: shows the system's prompt. It is shown once: after an answer the system never shows it again. */
  requestIos(): Promise<NotificationStatus>;
  /** Android: asks for POST_NOTIFICATIONS. */
  requestAndroid(): Promise<"granted" | "denied" | "never_ask_again">;
}

/** Android 13 (API 33) is the first release that asks before posting notifications. */
const ANDROID_ASKS_FROM = 33;

async function askIos(
  platform: r<PermissionPlatform>,
): Promise<PermissionResult> {
  const now = await platform.readIos();
  if (notificationsAllowed(now)) return "granted";
  // Answered before: the system does not show its prompt again, so asking would be a tap that does nothing.
  if (now === "denied") return "blocked";
  return notificationsAllowed(await platform.requestIos())
    ? "granted"
    : "denied";
}

/**
 * Asks to show notifications. On iOS that is the system's authorization
 * request; before Android 13 nothing is asked and they are allowed; from
 * Android 13 it is the POST_NOTIFICATIONS prompt. The answer says whether the
 * person can still be asked, so the screen can send them to the system's
 * settings when they cannot.
 */
export async function requestNotificationPermission(
  platform: r<PermissionPlatform>,
): Promise<PermissionResult> {
  if (platform.os === "ios") return askIos(platform);
  if (Number(platform.version) < ANDROID_ASKS_FROM) return "granted";
  const answer = await platform.requestAndroid();
  if (answer === "granted") return "granted";
  return answer === "never_ask_again" ? "blocked" : "denied";
}
