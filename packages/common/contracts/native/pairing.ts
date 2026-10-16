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
 * new countdown. `expiresAt` is the display bound the countdown runs to.
 */
export const ShowPairingCodeRequest = type({
  "+": "reject",
  code: WhatsAppPairingCode,
  expiresAt: EpochMs,
});
export type ShowPairingCodeRequest = typeof ShowPairingCodeRequest.infer;

/**
 * Where the code can be seen outside the app: `live_activity` (iOS), the
 * `picture_in_picture` window that opens when WhatsApp is opened (Android),
 * the `notification` fallback where that window is unavailable, or `none`
 * when the person turned the display off for this app.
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
