import { type } from "arktype";
import { WhatsAppPhoneNumber } from "../connector";
import {
  STORE_PURCHASE_TOKEN_MAX_LENGTH,
  STORE_RESTORE_MAX,
  STORE_SIGNED_TRANSACTION_MAX_LENGTH,
  SUBSCRIPTION_PAGE_DEFAULT,
  SUBSCRIPTION_PAGE_MAX,
} from "../limits";
import { StorePlanId } from "../plans";
import { OpaqueId, SafeNonnegativeRevision } from "../source";

/** The stores a Space is billed through (C129). */
export const StoreName = type("'app_store' | 'google_play'");
export type StoreName = typeof StoreName.infer;

// An App Store transaction is a compact JWS: three base64url segments.
const SignedTransaction = type("string")
  .atMostLength(STORE_SIGNED_TRANSACTION_MAX_LENGTH)
  .matching(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
// A Play purchase token is opaque printable text.
const PurchaseToken = type("string > 0")
  .atMostLength(STORE_PURCHASE_TOKEN_MAX_LENGTH)
  .matching(/^[\x21-\x7e]+$/);

/** What the store gave the app for one purchase: the server verifies it against the store. */
export const StorePurchase = type({
  "+": "reject",
  store: "'app_store'",
  signedTransaction: SignedTransaction,
}).or({
  "+": "reject",
  store: "'google_play'",
  purchaseToken: PurchaseToken,
});
export type StorePurchase = typeof StorePurchase.infer;

/**
 * `POST /v2/billing/purchases`: the app bought a subscription and sends the store's proof. The server
 * verifies it, records the subscription and makes a Space available to create (or, with `groupId`, funds
 * that paused Space again). Sending the same purchase again changes nothing.
 */
export const SubmitPurchase = type({
  "+": "reject",
  purchase: StorePurchase,
  "groupId?": OpaqueId,
});
export type SubmitPurchase = typeof SubmitPurchase.infer;

/** `POST /v2/billing/restore`: the purchases the store still holds for the person's account. */
export const RestorePurchases = type({
  "+": "reject",
  purchases: StorePurchase.array()
    .atLeastLength(1)
    .atMostLength(STORE_RESTORE_MAX),
});
export type RestorePurchases = typeof RestorePurchases.infer;

const PageLimit = type("string.numeric.parse").narrow(
  (value) =>
    Number.isInteger(value) && value >= 1 && value <= SUBSCRIPTION_PAGE_MAX,
);
export const SubscriptionsPage = type({
  "+": "reject",
  "after?": OpaqueId,
  limit: PageLimit.default(String(SUBSCRIPTION_PAGE_DEFAULT)),
});
export type SubscriptionsPage = typeof SubscriptionsPage.infer;

/**
 * Where a subscription stands: `active` and `grace` (the store is retrying a payment) carry access until
 * `accessUntil`; `lapsed` ended without renewing; `refunded` and `revoked` ended when the store took the
 * purchase back.
 */
export const SubscriptionState = type(
  "'active' | 'grace' | 'lapsed' | 'refunded' | 'revoked'",
);
export type SubscriptionState = typeof SubscriptionState.infer;

/**
 * One store subscription of the caller. `plan` and `slot` are what its product gives (C134): the app picks the
 * lowest slot no active subscription of the store holds for a new Space. `pendingPlan` is the plan that takes over
 * at the renewal when the store has scheduled a downgrade (BP-07), else null. `groupId` is the Space it funds, null
 * while none does; `spaceAvailable` means the subscription can fund a Space the person has not created yet.
 */
export const SubscriptionView = type({
  "+": "reject",
  subscriptionId: OpaqueId,
  store: StoreName,
  productId: OpaqueId,
  plan: StorePlanId,
  slot: "number.integer >= 1",
  state: SubscriptionState,
  accessUntil: SafeNonnegativeRevision,
  pendingPlan: StorePlanId.or("null"),
  groupId: OpaqueId.or("null"),
  spaceAvailable: "boolean",
});
export type SubscriptionView = typeof SubscriptionView.infer;

/** Why a purchase was not accepted; the server logs the code and never the proof. */
export const PurchaseRefusal = type(
  "'invalid_proof' | 'wrong_app' | 'unknown_product' | 'wrong_account' | 'sandbox_refused'",
);
export type PurchaseRefusal = typeof PurchaseRefusal.infer;

/**
 * What the server made of one purchase. One branch per kind, so `parseResponse` reads a kind a newer server
 * adds as `unsupported` (AP-11). `pending`: the store has not completed the payment, so nothing is entitled
 * yet. `unavailable`: this server has no products for that store yet (owner inputs).
 */
export const PurchaseAnswer = type({
  "+": "reject",
  kind: "'verified'",
  subscription: SubscriptionView,
})
  .or({ "+": "reject", kind: "'pending'" })
  .or({ "+": "reject", kind: "'refused'", reason: PurchaseRefusal })
  .or({ "+": "reject", kind: "'unavailable'" });
export type PurchaseAnswer = typeof PurchaseAnswer.infer;

// `group_not_billable`: `groupId` names no Space the caller owns that a subscription funds.
export const SubmitPurchaseResult = PurchaseAnswer.or({
  "+": "reject",
  kind: "'group_not_billable'",
});
export type SubmitPurchaseResult = typeof SubmitPurchaseResult.infer;

/** One answer per purchase sent, in the order sent, so the app can finish each store transaction on its own answer. */
export const RestorePurchasesResult = type({
  "+": "reject",
  kind: "'restored'",
  results: PurchaseAnswer.array().atMostLength(STORE_RESTORE_MAX),
});
export type RestorePurchasesResult = typeof RestorePurchasesResult.infer;

export const ListSubscriptionsResult = type({
  "+": "reject",
  kind: "'subscriptions'",
  items: SubscriptionView.array().atMostLength(SUBSCRIPTION_PAGE_MAX),
  next: OpaqueId.or("null"),
});
export type ListSubscriptionsResult = typeof ListSubscriptionsResult.infer;

/**
 * `POST /v2/billing/plan-bypass`: a staging build asks whether its linked phone number is on the staging allowlist
 * (C150). The server never knows a phone number otherwise: sign-in is an email, and the chat account's number stays on
 * the phone, so a build that has the bypass on sends the one number this request needs.
 */
export const PlanBypass = type({
  "+": "reject",
  phone: WhatsAppPhoneNumber,
});
export type PlanBypass = typeof PlanBypass.infer;

/**
 * What the bypass made of the number. `granted`: a Space of `plan` can be created now, with no store purchase (an
 * unused operator grant exists). `none`: no bypass applies, whatever the reason (production, a number that is not
 * listed), so the app buys as usual and the answer says nothing about who is listed.
 */
export const PlanBypassResult = type({
  "+": "reject",
  kind: "'granted'",
  plan: StorePlanId,
}).or({ "+": "reject", kind: "'none'" });
export type PlanBypassResult = typeof PlanBypassResult.infer;

export const InvalidBillingRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidBillingRequest = typeof InvalidBillingRequest.infer;
