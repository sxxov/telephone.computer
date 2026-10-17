import type { ShowPairingCodeResponse } from "@common/contracts/native/pairing";

/** Where the platform put the code outside the app, as `showPairingCode` answered (M11). */
type Presentation = ShowPairingCodeResponse["presentation"];

/**
 * What the code screen says about the code while the person is in WhatsApp
 * (NU-14). It follows what the platform call answered, so the screen never
 * promises a Dynamic Island, a floating window or a notification the phone
 * did not draw. When the code cannot be shown at all (Live Activities off on
 * iOS; picture-in-picture unavailable and notifications refused on Android),
 * it says so and tells the person to copy the code first. Null until the
 * platform answers: nothing is promised before then.
 */
export function displayNote(
  presentation: Presentation | null,
  platform: "ios" | "android",
): string | null {
  switch (presentation) {
    case null:
      return null;
    case "live_activity":
      return "While you're in WhatsApp, your Dynamic Island shows this code.";
    case "picture_in_picture":
      return "While you're in WhatsApp, a small floating window shows this code.";
    case "notification":
      return "While you're in WhatsApp, a notification shows this code.";
    case "none":
      return platform === "ios"
        ? "Live Activities are off for this app, so nothing will show this code while you're in WhatsApp. Copy it before you open WhatsApp."
        : "Floating windows and notifications are off for this app, so nothing will show this code while you're in WhatsApp. Copy it before you open WhatsApp.";
  }
}
