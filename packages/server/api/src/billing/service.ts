import type {
  PurchaseAnswer,
  RestorePurchasesResult,
  StoreName,
  StorePurchase,
  SubmitPurchase,
  SubmitPurchaseResult,
  SubscriptionsPage,
  SubscriptionView,
  ListSubscriptionsResult,
} from "@common/contracts/http/billing";
import type {
  createStoreSubscriptionQueries,
  StoreSnapshot,
  SubscriptionRecord,
} from "@server/common/control-db/queries/store-subscriptions";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { AppleVerifier } from "./apple";
import { closeDeletedAccounts } from "./close";
import type { GoogleVerifier } from "./google";
import type { PubSubVerifier } from "./pubsub";
import type { NotificationCheck, StoreCheck, StoreVerifier } from "./types";

type Subscriptions = ReturnType<typeof createStoreSubscriptionQueries>;
type Logger = r<ReturnType<typeof createLogger>>;

type BillingPolicy = {
  /** Subscriptions whose paid period ended that one sweep asks the store about. */
  sweepBatchSize: number;
  /** No replica asks the store about one subscription again for this long. */
  recheckIntervalMs: number;
  /** A store that cannot answer is believed this long past the paid period, then the period decides. */
  unreachableGraceMs: number;
  /** Paused Spaces one sweep expires. */
  expiryBatchSize: number;
  /** How long a notification id is kept to recognise a redelivery, and how many one sweep removes. */
  eventRetentionMs: number;
  eventPruneBatchSize: number;
};

type BillingDeps = {
  subscriptions: r<Subscriptions>;
  apple: r<AppleVerifier> | undefined;
  google: r<GoogleVerifier> | undefined;
  pubsub: r<PubSubVerifier> | undefined;
  clock: Clock;
  logger: Logger;
  registry: ReturnType<typeof createRegistry>;
  policy: r<BillingPolicy>;
};

/** How the store's notification went; the webhook answers the store with it. */
export type NotificationOutcome =
  | "processed"
  | "duplicate"
  | "ignored"
  | "unauthenticated"
  | "invalid"
  | "unavailable";

function viewOf(record: r<SubscriptionRecord>): SubscriptionView {
  return {
    subscriptionId: record.id,
    store: record.store,
    productId: record.productId,
    plan: record.plan,
    slot: record.slot,
    state: record.state,
    accessUntil: record.accessUntil,
    pendingPlan: record.pendingPlan,
    groupId: record.groupId,
    spaceAvailable: record.spaceAvailable,
  };
}

/** The store's own proof inside a purchase the app sent. */
function proofOf(purchase: r<StorePurchase>): string {
  return purchase.store === "app_store"
    ? purchase.signedTransaction
    : purchase.purchaseToken;
}

type Counter = {
  inc: (amount: number, labels: r<Record<string, string>>) => void;
};

/** What the service's parts share. */
type Parts = {
  subscriptions: r<Subscriptions>;
  verifiers: Readonly<Record<StoreName, r<StoreVerifier> | undefined>>;
  deps: r<BillingDeps>;
  counters: { purchases: Counter; notifications: Counter; sweeps: Counter };
};

/** Records a verified snapshot. */
function record(
  parts: r<Parts>,
  check: r<{ snapshot: StoreSnapshot }>,
  options: r<{ eventId: string | null; groupId: string | null }>,
  signal: AbortSignal,
) {
  return parts.subscriptions.apply(check.snapshot, options, signal);
}

async function submitOne(
  parts: r<Parts>,
  actor: string,
  input: r<SubmitPurchase>,
  signal: AbortSignal,
): Promise<SubmitPurchaseResult> {
  const verifier = parts.verifiers[input.purchase.store];
  if (verifier === undefined) return { kind: "unavailable" };
  const checked = await verifier.verifyPurchase(
    proofOf(input.purchase),
    actor,
    signal,
  );
  if (checked.kind === "pending") return { kind: "pending" };
  if (checked.kind === "refused")
    return { kind: "refused", reason: checked.reason };
  const groupId = input.groupId ?? null;
  const applied = await record(
    parts,
    checked,
    { eventId: null, groupId },
    signal,
  );
  const subscription = applied.subscription;
  // No row means the payer's account is gone; one for another payer cannot be this actor's.
  if (subscription === null || subscription.tenantId !== actor)
    return { kind: "refused", reason: "wrong_account" };
  if (groupId !== null && subscription.groupId !== groupId)
    return { kind: "group_not_billable" };
  return { kind: "verified", subscription: viewOf(subscription) };
}

/** One purchase, counted and logged as the boundary outcome. */
async function submit(
  parts: r<Parts>,
  actor: string,
  input: r<SubmitPurchase>,
  signal: AbortSignal,
): Promise<SubmitPurchaseResult> {
  const result = await submitOne(parts, actor, input, signal);
  const state =
    result.kind === "verified" ? result.subscription.state : result.kind;
  const kind = input.purchase.store;
  parts.counters.purchases.inc(1, { kind, state });
  parts.deps.logger.info("billing.purchase", {
    kind,
    state,
    tenantId: actor,
    ...(result.kind === "refused" ? { code: result.reason } : {}),
    ...(result.kind === "verified" && result.subscription.groupId !== null
      ? { groupId: result.subscription.groupId }
      : {}),
  });
  return result;
}

/** Verifies each purchase the store still holds for the person, one answer each in the order sent; a restore changes nothing already recorded. */
async function restore(
  parts: r<Parts>,
  actor: string,
  input: readonly r<StorePurchase>[],
  signal: AbortSignal,
): Promise<RestorePurchasesResult> {
  const results: PurchaseAnswer[] = [];
  for (const purchase of input) {
    const result = await submit(parts, actor, { purchase }, signal);
    // Without a group to fund, a purchase is never "not billable".
    results.push(
      result.kind === "group_not_billable"
        ? { kind: "refused", reason: "wrong_account" }
        : result,
    );
  }
  return { kind: "restored", results };
}

/** What a store notification check means for the webhook's answer, after recording its event. */
async function applyNotification(
  parts: r<Parts>,
  store: StoreName,
  check: r<NotificationCheck>,
  signal: AbortSignal,
): Promise<NotificationOutcome> {
  if (check.kind === "refused") {
    // A payload that fails the store's signature is not the store's; a genuine one for another app is ignored.
    if (check.reason === "invalid_proof") return "unauthenticated";
    return check.reason === "invalid_notification" ? "invalid" : "ignored";
  }
  if (check.kind === "ignored") return "ignored";
  const applied = await record(
    parts,
    check,
    { eventId: check.eventId, groupId: null },
    signal,
  );
  if (applied.duplicate) return "duplicate";
  parts.deps.logger.info("billing.notification", {
    kind: store,
    state: check.snapshot.state,
    tenantId: check.snapshot.tenantId,
    ...(applied.subscription?.groupId == null
      ? {}
      : { groupId: applied.subscription.groupId }),
  });
  return "processed";
}

/** Counts a webhook's outcome, and logs it unless the event was processed (that was logged with its state). */
async function counted(
  parts: r<Parts>,
  store: StoreName,
  outcome: Promise<NotificationOutcome>,
): Promise<NotificationOutcome> {
  const result = await outcome;
  parts.counters.notifications.inc(1, { kind: store, state: result });
  if (result !== "processed")
    parts.deps.logger.info("billing.notification_skipped", {
      kind: store,
      state: result,
    });
  return result;
}

type Due = Awaited<ReturnType<Subscriptions["claimDue"]>>[number];

/** Asks the store about one claimed subscription and records the answer, or lets the paid period decide. */
async function reconcileOne(
  parts: r<Parts>,
  due: r<Due>,
  signal: AbortSignal,
): Promise<"renewed" | "lapsed" | "skipped"> {
  const { deps } = parts;
  const verifier = parts.verifiers[due.store];
  let answer: StoreCheck | null = null;
  let reachable = true;
  if (verifier !== undefined) {
    try {
      answer = await verifier.current(due.storeRef, due.tenantId, signal);
    } catch (error) {
      reachable = false;
      deps.logger.error("billing.reconcile_failed", {
        kind: due.store,
        ...errorFields(error),
      });
    }
  }
  const none = { eventId: null, groupId: null };
  if (answer?.kind === "verified") {
    const applied = await record(parts, answer, none, signal);
    return applied.subscription?.state === "lapsed" ? "lapsed" : "renewed";
  }
  // An unreachable store is believed for a while: its notification may only be late.
  if (
    !reachable &&
    deps.clock.now() - due.accessUntil < deps.policy.unreachableGraceMs
  )
    return "skipped";
  await record(
    parts,
    {
      snapshot: {
        store: due.store,
        storeRef: due.storeRef,
        tenantId: due.tenantId,
        productId: due.productId,
        plan: due.plan,
        slot: due.slot,
        state: "lapsed",
        accessUntil: due.accessUntil,
        periodStart: due.periodStart,
        periodEnd: due.periodEnd,
        eventAt: due.eventAt,
        replaces: null,
        // A lapsed subscription renews nothing.
        pendingPlan: null,
      },
    },
    none,
    signal,
  );
  return "lapsed";
}

/**
 * One sweep (C38): subscriptions whose paid period ended are asked about at the store, so a renewal whose
 * notification never came is not paused; the rest lapse, which pauses their Spaces. Play is told to stop
 * charging the subscriptions of deleted accounts (P3-22). Then Spaces whose recovery ended are expired. Each store call is its own step, with no transaction open.
 */
async function sweep(
  parts: r<Parts>,
  signal: AbortSignal,
): Promise<{ due: number; expired: number; closed: number }> {
  const { clock, policy, logger } = parts.deps;
  const due = await parts.subscriptions.claimDue(
    policy.sweepBatchSize,
    clock.now() - policy.recheckIntervalMs,
    signal,
  );
  for (const one of due) {
    const state = await reconcileOne(parts, one, signal);
    parts.counters.sweeps.inc(1, { state });
    logger.info("billing.reconciled", {
      kind: one.store,
      state,
      tenantId: one.tenantId,
    });
  }
  const closed = await closeDeletedAccounts(
    {
      subscriptions: parts.subscriptions,
      google: parts.deps.google,
      clock,
      logger,
      sweeps: parts.counters.sweeps,
      policy,
    },
    signal,
  );
  const expired = await parts.subscriptions.expire(
    policy.expiryBatchSize,
    signal,
  );
  if (expired > 0) {
    parts.counters.sweeps.inc(expired, { state: "expired" });
    logger.info("billing.spaces_expired", { count: expired });
  }
  await parts.subscriptions.pruneEvents(
    clock.now() - policy.eventRetentionMs,
    policy.eventPruneBatchSize,
    signal,
  );
  return { due: due.length, expired, closed };
}

/**
 * Store billing (P3-19, C129): turns what the stores say into subscription rows and, through them, Space
 * entitlements. Each step is claim, verify, commit: the store is asked with no transaction open, and one batch
 * then records the answer, so a failure leaves nothing half done and every step is safe to repeat.
 */
export function createBillingService(deps: r<BillingDeps>) {
  const parts: Parts = {
    subscriptions: deps.subscriptions,
    verifiers: { app_store: deps.apple, google_play: deps.google },
    deps,
    counters: {
      purchases: deps.registry.counter("billing_purchases_total", [
        "kind",
        "state",
      ]),
      notifications: deps.registry.counter("billing_notifications_total", [
        "kind",
        "state",
      ]),
      sweeps: deps.registry.counter("billing_sweeps_total", ["state"]),
    },
  };
  return {
    submit: (actor: string, input: r<SubmitPurchase>, signal: AbortSignal) =>
      submit(parts, actor, input, signal),
    restore: (
      actor: string,
      input: readonly r<StorePurchase>[],
      signal: AbortSignal,
    ) => restore(parts, actor, input, signal),
    async list(
      actor: string,
      page: r<SubscriptionsPage>,
    ): Promise<ListSubscriptionsResult> {
      const listed = await deps.subscriptions.list(actor, page);
      return {
        kind: "subscriptions",
        items: listed.items.map(viewOf),
        next: listed.next,
      };
    },
    /** An App Store Server Notification v2 (the signed payload Apple posts). */
    appStoreNotification(
      signedPayload: string,
      signal: AbortSignal,
    ): Promise<NotificationOutcome> {
      if (deps.apple === undefined) return Promise.resolve("unavailable");
      const check = deps.apple.notification(signedPayload);
      return counted(
        parts,
        "app_store",
        applyNotification(parts, "app_store", check, signal),
      );
    },
    /** A Play Real-time Developer Notification, as Pub/Sub pushes it. */
    async playNotification(
      authorization: string | undefined,
      body: unknown,
      signal: AbortSignal,
    ): Promise<NotificationOutcome> {
      const { google, pubsub } = deps;
      if (google === undefined || pubsub === undefined) return "unavailable";
      const pushed = await pubsub.check(authorization, body);
      if (pushed.kind !== "message")
        return counted(parts, "google_play", Promise.resolve(pushed.kind));
      const check = await google.notification(
        pushed.messageId,
        pushed.notification,
        signal,
      );
      return counted(
        parts,
        "google_play",
        applyNotification(parts, "google_play", check, signal),
      );
    },
    sweep: (signal: AbortSignal) => sweep(parts, signal),
  };
}
export type BillingService = ReturnType<typeof createBillingService>;
