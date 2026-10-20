import * as Sentry from "@sentry/react-native";
import { Linking } from "react-native";

/** The part of React Native's `Linking` that opens the system's settings for this app. */
type SettingsLinking = {
  readonly openSettings: () => Promise<void>;
};

/**
 * Opens this app's page in the system's settings, where a permission that was
 * answered can be changed. A settings page that would not open is reported;
 * there is nothing else to do about it.
 */
export function openSystemSettings(
  linking: SettingsLinking = Linking,
  report: (error: unknown) => void = (error: unknown) =>
    Sentry.captureException(error),
): void {
  linking.openSettings().catch(report);
}
