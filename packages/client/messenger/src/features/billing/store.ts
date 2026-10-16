import type { StorePurchase } from "@common/contracts/http/billing";

/** A purchase the store holds, with how to tell the store it was delivered. */
export type HeldPurchase = {
  proof: StorePurchase;
  /** Tells the store the purchase was delivered (acknowledges it on Google Play, finishes it on the App Store). */
  finish: () => Promise<void>;
};

/** What buying one product came to. */
export type StorePurchaseResult =
  | ({ kind: "purchased" } & HeldPurchase)
  | { kind: "cancelled" }
  // The store needs more before the purchase completes (Ask to Buy, a payment that is not through).
  | { kind: "pending" }
  // The account already holds this subscription: its purchase is the one to send.
  | { kind: "already_owned" }
  | { kind: "unavailable" }
  | { kind: "failed" };

/**
 * The native store as the app uses it (C129): one purchase, and the purchases it still holds. The real one
 * is `createExpoIapStore`; tests pass a fake.
 */
export interface StorePort {
  /** Starts the store's purchase for the product, tagged with the account id the server checks. */
  purchase(
    request: r<{ productId: string; accountId: string }>,
  ): Promise<StorePurchaseResult>;
  /** The purchases of this build's products that the store still holds for the person. */
  held(productIds: ReadonlySet<string>): Promise<readonly HeldPurchase[]>;
}
