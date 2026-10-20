import * as Sentry from "@sentry/react-native";
import {
  AndroidHaptics,
  ImpactFeedbackStyle,
  impactAsync,
  performAndroidHapticsAsync,
  selectionAsync,
} from "expo-haptics";
import { PLATFORM } from "./platform";
import type { PlatformName } from "./text";

/** A haptic that failed is reported, never thrown: the gesture it marks goes on. */
function reported(played: Promise<void>): Promise<void> {
  return played.then(undefined, (error: unknown) => {
    Sentry.captureException(error);
  });
}

/** The feel of a gesture. Every function plays the platform's own haptic and never throws. */
export const haptic = {
  /** A light tap, as a control is pressed. */
  tap: (): Promise<void> => reported(impactAsync(ImpactFeedbackStyle.Light)),
  /** A step of a selection, as a choice moves. */
  selection: (): Promise<void> => reported(selectionAsync()),
  /**
   * The haptic of a long press on Android, from the system's own long-press
   * effect (it needs no permission). iOS's context menu gives its own, so this
   * is not called there.
   */
  longPress: (): Promise<void> =>
    reported(performAndroidHapticsAsync(AndroidHaptics.Long_Press)),
  /**
   * The tick as a swipe to reply crosses its distance (C137), as WhatsApp gives
   * one: the system's segment tick on Android, a light impact on iOS.
   */
  swipeTick: (platform: PlatformName = PLATFORM): Promise<void> =>
    reported(
      platform === "android"
        ? performAndroidHapticsAsync(AndroidHaptics.Segment_Tick)
        : impactAsync(ImpactFeedbackStyle.Light),
    ),
} as const;
