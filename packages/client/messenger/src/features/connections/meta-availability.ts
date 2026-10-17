import type { SourceNetwork } from "@common/contracts/source";

/**
 * Messenger sign-in was off while it ran the pinned Messenger Lite flow, whose
 * native start aborted the app (plan 006, research of 2026-09-30). It now signs
 * in on messenger.com's own page with the connector's cookie flow (NU-13), which
 * never runs that code, so it is on. The one place to turn a network off if a
 * device run finds it broken; reads from already linked accounts do not depend
 * on it.
 */
const MESSENGER_LINKING_ENABLED = true;

/** Whether the person can start linking this network from the app. */
export function linkingAvailable(network: SourceNetwork): boolean {
  return network !== "facebook_messenger" || MESSENGER_LINKING_ENABLED;
}
