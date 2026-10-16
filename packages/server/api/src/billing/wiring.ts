import type { ControlDb } from "@server/common/control-db/client";
import { createStoreSubscriptionQueries } from "@server/common/control-db/queries/store-subscriptions";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import {
  GROUP_RECOVERY_MS,
  STORE_EVENT_PRUNE_BATCH_SIZE,
  STORE_EVENT_RETENTION_MS,
  STORE_EXPIRY_BATCH_SIZE,
  STORE_RECHECK_INTERVAL_MS,
  STORE_SWEEP_BATCH_SIZE,
  STORE_UNREACHABLE_GRACE_MS,
} from "../limits";
import type { StoreVerifiers } from "./index";
import { createBillingService } from "./service";

/** The billing service over the control DB, with the verifiers the owner configured (none: every store answers unavailable). */
export function createBilling(
  db: ControlDb,
  clock: Clock,
  registry: ReturnType<typeof createRegistry>,
  verifiers: r<StoreVerifiers>,
  logger: r<ReturnType<typeof createLogger>>,
  range: r<{ readerVersion: number }>,
) {
  return createBillingService({
    subscriptions: createStoreSubscriptionQueries(db, clock, {
      recoveryMs: GROUP_RECOVERY_MS,
      requiredSchemaVersion: range.readerVersion,
    }),
    ...verifiers,
    clock,
    logger,
    registry,
    policy: {
      sweepBatchSize: STORE_SWEEP_BATCH_SIZE,
      recheckIntervalMs: STORE_RECHECK_INTERVAL_MS,
      unreachableGraceMs: STORE_UNREACHABLE_GRACE_MS,
      expiryBatchSize: STORE_EXPIRY_BATCH_SIZE,
      eventRetentionMs: STORE_EVENT_RETENTION_MS,
      eventPruneBatchSize: STORE_EVENT_PRUNE_BATCH_SIZE,
    },
  });
}

/** No store is configured. */
export const NO_STORES: r<StoreVerifiers> = {
  apple: undefined,
  google: undefined,
  pubsub: undefined,
};
