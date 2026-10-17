import * as Sentry from "@sentry/react-native";
import { AndroidHaptics, performAndroidHapticsAsync } from "expo-haptics";

/**
 * The haptic of a long press on Android, from the system's own long-press
 * effect (it needs no permission). iOS's context menu gives its own, so this
 * is not called there.
 */
export function longPressHaptic(): Promise<void> {
  return performAndroidHapticsAsync(AndroidHaptics.Long_Press).then(
    undefined,
    (error: unknown) => {
      Sentry.captureException(error);
    },
  );
}
