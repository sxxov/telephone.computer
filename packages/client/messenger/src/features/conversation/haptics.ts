import * as Sentry from "@sentry/react-native";
import {
  AndroidHaptics,
  ImpactFeedbackStyle,
  impactAsync,
  performAndroidHapticsAsync,
} from "expo-haptics";

/** A haptic that failed is reported, never thrown: the gesture it marks goes on. */
function reported(played: Promise<void>): Promise<void> {
  return played.then(undefined, (error: unknown) => {
    Sentry.captureException(error);
  });
}

/**
 * The haptic of a long press on Android, from the system's own long-press
 * effect (it needs no permission). iOS's context menu gives its own, so this
 * is not called there.
 */
export function longPressHaptic(): Promise<void> {
  return reported(performAndroidHapticsAsync(AndroidHaptics.Long_Press));
}

/**
 * The tick as a swipe to reply crosses its distance (C137), as WhatsApp gives
 * one: the system's segment tick on Android, a light impact on iOS.
 */
export function swipeHaptic(platform: "ios" | "android"): Promise<void> {
  return reported(
    platform === "android"
      ? performAndroidHapticsAsync(AndroidHaptics.Segment_Tick)
      : impactAsync(ImpactFeedbackStyle.Light),
  );
}
