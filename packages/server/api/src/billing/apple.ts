import type {
  PurchaseRefusal,
  SubscriptionState,
} from "@common/contracts/http/billing";
import { monthBefore, type StorePlanId } from "@common/contracts/plans";
import type { StoreSnapshot } from "@server/common/control-db/queries/store-subscriptions";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { type, type Type } from "arktype";
import type { AppleJwsVerifier } from "./apple-chain";
import type { PlanSlot } from "./products";
import type { NotificationCheck, StoreCheck, StoreVerifier } from "./types";

const Millis = type("number.integer >= 0");
/** The fields this server reads of Apple's signed transaction (JWSTransactionDecodedPayload). */
const AppleTransaction = type({
  transactionId: "string > 0",
  originalTransactionId: "string > 0",
  bundleId: "string > 0",
  productId: "string > 0",
  type: "string",
  environment: "string",
  signedDate: Millis,
  "purchaseDate?": Millis,
  "expiresDate?": Millis,
  "revocationDate?": Millis,
  "appAccountToken?": "string",
});
type AppleTransaction = typeof AppleTransaction.infer;
/**
 * The renewal record (JWSRenewalInfoDecodedPayload): the end of a grace period, when Apple granted one, and the
 * product that renews next (it differs from the transaction's after a downgrade, until the renewal) unless
 * auto-renew is off (`autoRenewStatus` 0).
 */
const AppleRenewal = type({
  "gracePeriodExpiresDate?": Millis,
  "autoRenewProductId?": "string > 0",
  "autoRenewStatus?": "number.integer",
});
type AppleRenewal = typeof AppleRenewal.infer;
/** Apple's subscription status: 1 active, 2 expired, 3 in billing retry, 4 in grace period, 5 revoked. */
const AppleStatus = type("number.integer").atLeast(1).atMost(5);
const AppleNotification = type({
  notificationType: "string > 0",
  "subtype?": "string",
  notificationUUID: "string > 0",
  signedDate: Millis,
  "data?": {
    environment: "string",
    bundleId: "string > 0",
    "signedTransactionInfo?": "string",
    "signedRenewalInfo?": "string",
    "status?": AppleStatus,
  },
});

const SUBSCRIPTION_TYPE = "Auto-Renewable Subscription";

/** What the App Store Server API answers for one subscription: Apple's signed records, to be verified. */
export type AppleSubscriptionStatus = {
  signedTransactionInfo: string;
  signedRenewalInfo: string | null;
  status: number;
};

/** The App Store Server API as the verifier calls it; the adapter holds the key and the HTTP. */
export interface AppStoreServerApi {
  /** The current status of the subscription chain, or null when Apple has no such transaction. */
  subscriptionStatus(
    originalTransactionId: string,
    signal: AbortSignal,
  ): Promise<AppleSubscriptionStatus | null>;
}

type AppleConfig = {
  bundleId: string;
  /** The product ids this app sells, each with the plan and slot it gives (C134). */
  products: ReadonlyMap<string, PlanSlot>;
  allowSandbox: boolean;
};

type Facts = {
  transaction: r<AppleTransaction>;
  product: r<PlanSlot>;
  renewal: r<AppleRenewal> | null;
  /** The plan Apple says renews next when it is not the transaction's (a scheduled downgrade), else null. */
  pending: StorePlanId | null;
  status: number | null;
  notificationType: string | null;
  subtype: string | null;
  /** When Apple signed what these facts come from: it orders the event. */
  eventAt: number;
};

type Paid = { state: SubscriptionState; accessUntil: number };

/** A refund or a revocation: access ended when Apple took the purchase back, or when it was paid for if sooner. */
function takenBack(facts: r<Facts>): Paid | null {
  const { transaction, status, notificationType } = facts;
  const revokedAt = transaction.revocationDate;
  if (revokedAt === undefined && status !== 5) return null;
  return {
    state: notificationType === "REVOKE" ? "revoked" : "refunded",
    accessUntil: Math.min(
      transaction.expiresDate ?? 0,
      revokedAt ?? facts.eventAt,
    ),
  };
}

/** The state from Apple's status code (the notification's `data.status`, or the Server API's). */
function fromStatus(
  facts: r<Facts>,
  paidEnd: number,
  expires: number,
): Paid | null {
  const { status } = facts;
  if (status === 1) return { state: "active", accessUntil: expires };
  if (status === 2 || status === 3)
    return { state: "lapsed", accessUntil: paidEnd };
  return status === 4 ? { state: "grace", accessUntil: paidEnd } : null;
}

/** The state from a notification's type, when it came without a status code. */
function fromNotification(facts: r<Facts>, paidEnd: number): Paid | null {
  const { notificationType, subtype } = facts;
  if (
    notificationType === "EXPIRED" ||
    notificationType === "GRACE_PERIOD_EXPIRED"
  )
    return { state: "lapsed", accessUntil: paidEnd };
  if (notificationType === "DID_FAIL_TO_RENEW")
    return subtype === "GRACE_PERIOD"
      ? { state: "grace", accessUntil: paidEnd }
      : { state: "lapsed", accessUntil: paidEnd };
  return null;
}

/**
 * The state Apple's records give, and when access ended or ends. Access lasted through a grace period Apple
 * granted, so a lapsed or grace subscription's end is the later of the paid period and the grace period.
 */
function stateOf(facts: r<Facts>, now: number): Paid {
  const expires = facts.transaction.expiresDate ?? 0;
  const paidEnd = Math.max(expires, facts.renewal?.gracePeriodExpiresDate ?? 0);
  return (
    takenBack(facts) ??
    fromStatus(facts, paidEnd, expires) ??
    fromNotification(facts, paidEnd) ??
    (expires > now
      ? { state: "active", accessUntil: expires }
      : { state: "lapsed", accessUntil: paidEnd })
  );
}

/**
 * The billing period the transaction pays for: from the day it was bought (a renewal, or an upgrade, which starts
 * a new period at once) to its expiry, or a month before the expiry when Apple gave no sensible purchase date.
 */
function periodOf(transaction: r<AppleTransaction>) {
  const end = transaction.expiresDate ?? 0;
  const bought = transaction.purchaseDate;
  return {
    periodStart:
      bought !== undefined && bought < end ? bought : monthBefore(end),
    periodEnd: end,
  };
}

/** A transaction's facts as a snapshot; the payer is the account token the app set at purchase. */
function snapshotOf(
  facts: r<Facts>,
  tenantId: string,
  now: number,
): StoreSnapshot {
  const { state, accessUntil } = stateOf(facts, now);
  return {
    store: "app_store",
    storeRef: facts.transaction.originalTransactionId,
    tenantId,
    productId: facts.transaction.productId,
    plan: facts.product.plan,
    slot: facts.product.slot,
    state,
    accessUntil,
    ...periodOf(facts.transaction),
    eventAt: facts.eventAt,
    replaces: null,
    pendingPlan: facts.pending,
  };
}

type Logger = r<ReturnType<typeof createLogger>>;

type AppleDeps = {
  config: r<AppleConfig>;
  verifyJws: AppleJwsVerifier;
  /** The App Store Server API, when its key is configured. */
  api: r<AppStoreServerApi> | undefined;
  clock: { now: () => number };
  logger: Logger;
};

/** Verifies one signed record and reads it as `schema`; null (logged by code) when it is not Apple's or not shaped so. */
function readSigned<S extends Type>(
  deps: r<AppleDeps>,
  token: string,
  schema: S,
): S["infer"] | null {
  const checked = deps.verifyJws(token);
  if (checked.kind === "refused") {
    deps.logger.warn("billing.proof_refused", {
      kind: "app_store",
      code: checked.reason,
    });
    return null;
  }
  const value = schema(checked.payload);
  if (value instanceof type.errors) {
    deps.logger.warn("billing.proof_refused", {
      kind: "app_store",
      code: "payload",
    });
    return null;
  }
  return value;
}

/** The refusal for a transaction that is not a subscription to one of this app's products. */
function refusalOf(
  config: r<AppleConfig>,
  transaction: r<AppleTransaction>,
  product: r<PlanSlot> | undefined,
): PurchaseRefusal | null {
  if (transaction.bundleId !== config.bundleId) return "wrong_app";
  if (
    transaction.type !== SUBSCRIPTION_TYPE ||
    product === undefined ||
    transaction.expiresDate === undefined
  )
    return "unknown_product";
  if (transaction.environment === "Sandbox")
    return config.allowSandbox ? null : "sandbox_refused";
  return transaction.environment === "Production" ? null : "invalid_proof";
}

type Records = {
  transaction: AppleTransaction;
  product: PlanSlot;
  renewal: AppleRenewal | null;
  pending: StorePlanId | null;
};

/**
 * The plan that renews next, when it is not the bought one: the renewal record's product, if it is another plan of
 * the same slot (a Space's plan only ever changes inside its slot). Null when Apple names none, auto-renew is off,
 * or the product is not one this app sells.
 */
function pendingOf(
  products: ReadonlyMap<string, r<PlanSlot>>,
  bought: r<PlanSlot>,
  renewal: r<AppleRenewal> | null,
): StorePlanId | null {
  if (
    renewal === null ||
    renewal.autoRenewStatus === 0 ||
    renewal.autoRenewProductId === undefined
  )
    return null;
  const next = products.get(renewal.autoRenewProductId);
  return next !== undefined &&
    next.slot === bought.slot &&
    next.plan !== bought.plan
    ? next.plan
    : null;
}

/** Reads a transaction JWS and the renewal record that goes with it, checked as this app's. */
function readRecords(
  deps: r<AppleDeps>,
  signedTransaction: string,
  signedRenewal: string | null | undefined,
): Records | PurchaseRefusal {
  const transaction = readSigned(deps, signedTransaction, AppleTransaction);
  if (transaction === null) return "invalid_proof";
  const product = deps.config.products.get(transaction.productId);
  const refusal = refusalOf(deps.config, transaction, product);
  if (refusal !== null || product === undefined)
    return refusal ?? "unknown_product";
  const renewal =
    signedRenewal === null || signedRenewal === undefined
      ? null
      : readSigned(deps, signedRenewal, AppleRenewal);
  return {
    transaction,
    product,
    renewal,
    pending: pendingOf(deps.config.products, product, renewal),
  };
}

/** Apple's own answer for the chain, or null when none is configured or Apple has none. */
async function freshFacts(
  deps: r<AppleDeps>,
  originalTransactionId: string,
  signal: AbortSignal,
): Promise<Facts | null> {
  if (deps.api === undefined) return null;
  const answer = await deps.api.subscriptionStatus(
    originalTransactionId,
    signal,
  );
  if (answer === null) return null;
  const records = readRecords(
    deps,
    answer.signedTransactionInfo,
    answer.signedRenewalInfo,
  );
  // Apple's own answer failed the checks: the signing chain or the app is not what is configured.
  if (typeof records === "string")
    throw new AppError("app_store_answer_invalid", {});
  return {
    ...records,
    status: answer.status,
    notificationType: null,
    subtype: null,
    eventAt: records.transaction.signedDate,
  };
}

/** Verifies a transaction the app sent for `userId`. Apple's own answer, when it can give one, wins. */
async function verifyPurchase(
  deps: r<AppleDeps>,
  signedTransaction: string,
  userId: string,
  signal: AbortSignal,
): Promise<StoreCheck> {
  const records = readRecords(deps, signedTransaction, null);
  if (typeof records === "string") return { kind: "refused", reason: records };
  const { transaction } = records;
  if (transaction.appAccountToken?.toLowerCase() !== userId.toLowerCase())
    return { kind: "refused", reason: "wrong_account" };
  let facts: Facts = {
    ...records,
    status: null,
    notificationType: null,
    subtype: null,
    eventAt: transaction.signedDate,
  };
  try {
    // The transaction proves what Apple signed; Apple's answer also knows of a refund or a lapse since.
    facts =
      (await freshFacts(deps, transaction.originalTransactionId, signal)) ??
      facts;
  } catch (error) {
    if (!(error instanceof AppError && error.code === "app_store_unreachable"))
      throw error;
    deps.logger.warn("billing.store_unreachable", { kind: "app_store" });
  }
  return {
    kind: "verified",
    snapshot: snapshotOf(facts, userId, deps.clock.now()),
  };
}

/** An App Store Server Notification v2: the signed payload Apple posts to the webhook. */
function readNotification(
  deps: r<AppleDeps>,
  signedPayload: string,
): NotificationCheck {
  const notification = readSigned(deps, signedPayload, AppleNotification);
  if (notification === null)
    return { kind: "refused", reason: "invalid_proof" };
  const data = notification.data;
  // A test ping and the notifications about purchases other than a subscription's transaction carry none.
  if (data?.signedTransactionInfo === undefined) return { kind: "ignored" };
  const records = readRecords(
    deps,
    data.signedTransactionInfo,
    data.signedRenewalInfo,
  );
  if (typeof records === "string") return { kind: "refused", reason: records };
  const token = records.transaction.appAccountToken;
  // A subscription bought outside the app names no user, so it funds no Space.
  if (token === undefined) return { kind: "ignored" };
  return {
    kind: "event",
    eventId: notification.notificationUUID,
    snapshot: snapshotOf(
      {
        ...records,
        status: data.status ?? null,
        notificationType: notification.notificationType,
        subtype: notification.subtype ?? null,
        eventAt: notification.signedDate,
      },
      token.toLowerCase(),
      deps.clock.now(),
    ),
  };
}

/**
 * App Store verification (C129). A transaction the app sends, a notification (App Store Server Notifications
 * v2) and the App Store Server API's status answer are all Apple-signed JWS, checked against Apple's root
 * certificates (injected, so tests sign with their own chain); what they say is then checked against this
 * app's bundle id, its product ids and the sandbox setting.
 */
export function createAppleVerifier(deps: r<AppleDeps>) {
  return {
    verifyPurchase: (
      signedTransaction: string,
      userId: string,
      signal: AbortSignal,
    ) => verifyPurchase(deps, signedTransaction, userId, signal),
    async current(
      ref: string,
      tenantId: string,
      signal: AbortSignal,
    ): Promise<StoreCheck | null> {
      const facts = await freshFacts(deps, ref, signal);
      if (facts === null) return null;
      const owner =
        facts.transaction.appAccountToken?.toLowerCase() ?? tenantId;
      return {
        kind: "verified",
        snapshot: snapshotOf(facts, owner, deps.clock.now()),
      };
    },
    notification: (signedPayload: string) =>
      readNotification(deps, signedPayload),
  } satisfies StoreVerifier & {
    notification: (payload: string) => NotificationCheck;
  };
}
export type AppleVerifier = ReturnType<typeof createAppleVerifier>;
