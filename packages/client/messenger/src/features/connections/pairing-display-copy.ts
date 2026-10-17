import type { ShowPairingCodeResponse } from "@common/contracts/native/pairing";

/** Where the platform put the code outside the app, as `showPairingCode` answered (M11). */
type Presentation = ShowPairingCodeResponse["presentation"];

/**
 * What the code screen says about the code while the person is in WhatsApp
 * (NU-14). It follows what the platform call answered, so the screen never
 * promises a Live Activity, a floating window or a notification the phone did
 * not draw. `none` has several causes (Live Activities off or refused, no
 * picture-in-picture and no notifications, a call that failed), so its words
 * name none of them: nothing can show the code, copy it first. Null until the
 * platform answers: nothing is promised before then.
 */
export function displayNote(presentation: Presentation | null): string | null {
  switch (presentation) {
    case null:
      return null;
    case "live_activity":
      return "A Live Activity shows this code on your Lock Screen, and in the Dynamic Island on iPhones that have one.";
    case "picture_in_picture":
      // The window opens through the in-app "Open WhatsApp" button only.
      return "Open WhatsApp from here and a small floating window keeps this code in view.";
    case "notification":
      return "While you're in WhatsApp, a notification shows this code.";
    case "none":
      return "Nothing can show this code while you're in WhatsApp. Copy it before you open WhatsApp.";
  }
}

/**
 * What "Before You Switch" says about the code while the person is in
 * WhatsApp. The platform has not been asked yet (it answers when the code is
 * shown), so no window is promised: the page after this one says what the
 * phone did, with `displayNote`.
 */
export const BEFORE_NOTE =
  "Keep this app open in the background. The next page shows your code, and says whether your phone can keep it in view while you're in WhatsApp.";
