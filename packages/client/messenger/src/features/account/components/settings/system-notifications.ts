/** What the system holds about this app's notifications (iOS): as much of it as Settings reads. */
type Authorization = { readonly granted: boolean };

/** The row's value: whether the system lets the app show notifications; null until it has answered. */
export function permissionText(
  authorization: r<Authorization> | null | undefined,
): string | null {
  if (authorization === undefined || authorization === null) return null;
  return authorization.granted ? "On" : "Off";
}

/** The part of React Native's `Linking` that opens the system's settings for this app. */
interface SettingsLinking {
  readonly openSettings: () => Promise<void>;
}

/**
 * Opens this app's page in the system's settings, where iOS keeps the
 * notification permission. A settings page that would not open is reported;
 * there is nothing else to do about it.
 */
export function openSystemSettings(
  linking: SettingsLinking,
  report: (error: unknown) => void,
): void {
  linking.openSettings().catch(report);
}
