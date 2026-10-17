import type { createStoreSubscriptionQueries } from "@server/common/control-db/queries/store-subscriptions";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { GoogleVerifier } from "./google";

type CloseDeps = {
  subscriptions: r<
    Pick<
      ReturnType<typeof createStoreSubscriptionQueries>,
      "claimClosing" | "markClosed"
    >
  >;
  google: r<Pick<GoogleVerifier, "close">> | undefined;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
  sweeps: {
    inc: (amount: number, labels: r<Record<string, string>>) => void;
  };
  /** The sweep's batch and the wait before a subscription is tried again. */
  policy: r<{ sweepBatchSize: number; recheckIntervalMs: number }>;
};

/**
 * Closes, at Google Play, the subscriptions of accounts that were deleted (P3-22), so Play stops charging a
 * person who has no account to use what they pay for. The deletion marked them in its own batch; each is claimed,
 * Play is asked with no transaction open, and one write then clears the mark. A subscription Play cannot be
 * reached about keeps its mark and is claimed again after the recheck interval. Apple's subscriptions have no such
 * call: the deletion tells the person to cancel in Settings. Returns how many were closed.
 */
export async function closeDeletedAccounts(
  deps: r<CloseDeps>,
  signal: AbortSignal,
): Promise<number> {
  const { google, subscriptions, policy, logger } = deps;
  if (google === undefined) return 0;
  const claimed = await subscriptions.claimClosing(
    policy.sweepBatchSize,
    deps.clock.now() - policy.recheckIntervalMs,
    signal,
  );
  let closed = 0;
  for (const one of claimed) {
    let state: "cancelled" | "gone";
    try {
      state = await google.close(one.storeRef, signal);
    } catch (error) {
      logger.error("billing.close_failed", {
        kind: one.store,
        ...errorFields(error),
      });
      continue;
    }
    await subscriptions.markClosed(one.id, signal);
    closed += 1;
    deps.sweeps.inc(1, { state: "closed" });
    logger.info("billing.closed", {
      kind: one.store,
      state,
      tenantId: one.tenantId,
    });
  }
  return closed;
}
