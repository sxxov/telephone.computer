import type { SourceNetwork } from "@common/contracts/source";

/**
 * Messenger sign-in stays off until its native start is fixed: the pinned
 * Messenger Lite flow aborts the app when it starts (plan 006, research of
 * 2026-09-30). The old Connections screen already showed "temporarily
 * unavailable" instead of the action. Turn this on with the reviewed fix and
 * a simulator start-and-cancel proof; reads from already linked Messenger
 * accounts do not depend on it.
 */
const MESSENGER_LINKING_ENABLED = false;

/** Whether the person can start linking this network from the app. */
export function linkingAvailable(network: SourceNetwork): boolean {
  return network !== "facebook_messenger" || MESSENGER_LINKING_ENABLED;
}
