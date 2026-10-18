import { type } from "arktype";
import { WhatsAppPairingCode } from "../connector";

// Platform calls that keep the WhatsApp pairing code in view while the person
// is in WhatsApp (plan064 M11, C127): a Live Activity on iOS, a
// picture-in-picture window or a notification on Android. Swift and Kotlin
// answer them with no connector open. The code is never logged, never put in
// a URL and never sent to analytics or Sentry.

/** Milliseconds since the Unix epoch. */
const EpochMs = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * Shows the code, replacing any code already shown: a re-issued code starts a
 * new countdown. `expiresAt` is the display bound the countdown runs to. On
 * Android the code is the guide window's last step.
 */
export const ShowPairingCodeRequest = type({
  "+": "reject",
  code: WhatsAppPairingCode,
  expiresAt: EpochMs,
});
export type ShowPairingCodeRequest = typeof ShowPairingCodeRequest.infer;

/**
 * Where the code can be seen outside the app: `live_activity` (iOS), the
 * `picture_in_picture` guide window (Android), the `notification` fallback
 * where that window is unavailable, or `none` when the person turned the
 * display off for this app.
 */
export const ShowPairingCodeResponse = type({
  presentation:
    "'live_activity' | 'picture_in_picture' | 'notification' | 'none'",
});
export type ShowPairingCodeResponse = typeof ShowPairingCodeResponse.infer;

/** Why the code is no longer needed; the display says it for a moment, then goes. */
export const PairingEndReason = type(
  "'linked' | 'expired' | 'cancelled' | 'failed'",
);
export type PairingEndReason = typeof PairingEndReason.infer;

export const EndPairingCodeRequest = type({
  "+": "reject",
  reason: PairingEndReason,
});
export type EndPairingCodeRequest = typeof EndPairingCodeRequest.infer;

/** Whether a code was being shown. */
export const EndPairingCodeResponse = type({ ended: "boolean" });
export type EndPairingCodeResponse = typeof EndPairingCodeResponse.infer;

/**
 * Opens the WhatsApp app and nothing inside it: no deep link reaches Linked
 * devices (research 2026-10-16T23-22-19). `opened` is false when WhatsApp is
 * not installed.
 */
export const OpenWhatsAppResponse = type({ opened: "boolean" });
export type OpenWhatsAppResponse = typeof OpenWhatsAppResponse.infer;

/** How many steps the guide has: open WhatsApp, profile, Linked devices, Link a device, Link with phone number, the code. */
export const PAIRING_GUIDE_STEPS = 6;

/**
 * The guide window's own state, sent to the app whenever the person moves it
 * with Back or Next or it moves itself (the Android event
 * `onPairingGuideChange`, a payload that is not a bridge call). `step` counts
 * from 1; `open` is false once the window is gone, closed or never entered;
 * `result` is how the link ended while the window still waits to be left with
 * Return to app. The code is never part of it.
 */
export const PairingGuideChange = type({
  "+": "reject",
  step: type("number.integer >= 1").atMost(PAIRING_GUIDE_STEPS),
  open: "boolean",
  result: "'linked' | 'expired' | 'failed' | null",
});
export type PairingGuideChange = typeof PairingGuideChange.infer;
