import {
  notificationsAllowed,
  type NotificationStatus,
} from "../../../auth/notification-permission";

/** What the iOS notifications row says, from the system's status. */
type SystemRow = {
  /** The app has never asked: the row asks, with the system's own prompt, and does not open the settings. */
  ask: boolean;
  /** "On" or "Off"; null until the system has answered, and while the row asks. */
  value: string | null;
};

/**
 * The row for the system's status. iOS lists an app's notifications in its
 * settings only after the app has asked, so a status of `not_determined`
 * is an invitation to ask; any other answer is the permission as it stands,
 * which the system's settings change.
 */
export function systemRow(
  status: NotificationStatus | null | undefined,
): SystemRow {
  if (status === undefined || status === null)
    return { ask: false, value: null };
  if (status === "not_determined") return { ask: true, value: null };
  return { ask: false, value: notificationsAllowed(status) ? "On" : "Off" };
}

/** The part of React Native's `Linking` that opens the system's settings for this app. */
interface SettingsLinking {
  readonly openSettings: () => Promise<void>;
}

/**
 * Opens this app's page in the system's settings, where iOS keeps the
 * notification permission once it was answered. A settings page that would not
 * open is reported; there is nothing else to do about it.
 */
export function openSystemSettings(
  linking: SettingsLinking,
  report: (error: unknown) => void,
): void {
  linking.openSettings().catch(report);
}
