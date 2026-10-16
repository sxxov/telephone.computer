// The first run's "Get a Nudge" step asks the system for permission to show
// notifications (FTUE09). What the platform can answer is read here; the
// libraries are passed in, so unit tests pass fakes.

export type PermissionResult = "granted" | "denied" | "unavailable";

/** The platform's permission API, as much as the step uses. */
export interface PermissionPlatform {
  readonly os: string;
  /** Android's API level; unused elsewhere. */
  readonly version: number | string;
  /** Asks Android for POST_NOTIFICATIONS. */
  requestAndroid(): Promise<"granted" | "denied" | "never_ask_again">;
}

/** Android 13 (API 33) is the first release that asks before posting notifications. */
const ANDROID_ASKS_FROM = 33;

/**
 * Asks to show notifications. Before Android 13 nothing is asked and they are
 * allowed. On iOS the app has no call for the system prompt yet (push waits
 * for the Apple Developer Program, C112), so the answer is `unavailable` and
 * the person is not left waiting on a prompt that never comes.
 */
export async function requestNotificationPermission(
  platform: r<PermissionPlatform>,
): Promise<PermissionResult> {
  if (platform.os !== "android") return "unavailable";
  if (Number(platform.version) < ANDROID_ASKS_FROM) return "granted";
  const answer = await platform.requestAndroid();
  return answer === "granted" ? "granted" : "denied";
}
