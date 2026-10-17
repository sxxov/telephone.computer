import type { SourceNetwork } from "@common/contracts/source";

/**
 * Messenger sign-in is gated: the owner turns it on after their own Meta check,
 * which follows the WhatsApp verification (UI-08, M15). The path is built: it
 * signs in on messenger.com's own page with the connector's cookie flow (NU-13),
 * which never runs the Lite flow whose native start aborted the app (plan 006,
 * research of 2026-09-30), and its tests run with this on. Flip it when the
 * owner says; reads from already linked accounts do not depend on it.
 */
const MESSENGER_LINKING_ENABLED = false;

/**
 * Whether the person can start linking this network from the app. A caller
 * that tests the Messenger path passes `messengerLinking: true`.
 */
export function linkingAvailable(
  network: SourceNetwork,
  messengerLinking: boolean = MESSENGER_LINKING_ENABLED,
): boolean {
  return network !== "facebook_messenger" || messengerLinking;
}
