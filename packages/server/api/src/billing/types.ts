import type { PurchaseRefusal } from "@common/contracts/http/billing";
import type { StoreSnapshot } from "@server/common/control-db/queries/store-subscriptions";

/** A store's proof or answer, checked: what it says about one subscription. */
export type StoreCheck =
  | { kind: "verified"; snapshot: StoreSnapshot }
  // The store has not completed the payment, so nothing is entitled yet.
  | { kind: "pending" }
  | { kind: "refused"; reason: PurchaseRefusal };

/** What one store notification means for the subscriptions. */
export type NotificationCheck =
  | {
      kind: "event";
      /** The store's id for this notification, recorded so a redelivery is recognised. */
      eventId: string;
      snapshot: StoreSnapshot;
    }
  // A notification that changes no subscription (a test ping, a purchase that is not ours).
  | { kind: "ignored" }
  | { kind: "refused"; reason: PurchaseRefusal | "invalid_notification" };

/**
 * One store's checks, as the billing service uses them. A refusal is a result; a failure to reach the store, or
 * an answer the store should not give, is thrown.
 */
export interface StoreVerifier {
  /** Verifies a purchase the app sent for `userId`. */
  verifyPurchase(
    purchase: string,
    userId: string,
    signal: AbortSignal,
  ): Promise<StoreCheck>;
  /**
   * The subscription's state according to the store now, for the sweep. Null when the store has no answer for
   * it, so the caller lets the paid period decide.
   */
  current(
    ref: string,
    tenantId: string,
    signal: AbortSignal,
  ): Promise<StoreCheck | null>;
}
