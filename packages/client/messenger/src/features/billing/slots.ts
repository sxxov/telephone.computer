import type { StoreName } from "@common/contracts/http/billing";
import type { Subscription } from "./requests";

/**
 * The lowest store slot that no active subscription of `store` holds, for a new paid Space (C134), or null when
 * all of the build's `slots` are held. A store account has one active subscription per slot, so a slot is free
 * once its subscription lapsed, was refunded or ended. A subscription of the other store holds a slot of that
 * store's account only.
 */
export function lowestFreeSlot(
  subscriptions: readonly r<
    Pick<Subscription, "store" | "slot" | "state" | "accessUntil">
  >[],
  store: StoreName,
  slots: number,
  now: number,
): number | null {
  const held = new Set(
    subscriptions
      .filter(
        (one) =>
          one.store === store &&
          (one.state === "active" || one.state === "grace") &&
          one.accessUntil > now,
      )
      .map((one) => one.slot),
  );
  for (let slot = 1; slot <= slots; slot += 1) if (!held.has(slot)) return slot;
  return null;
}
