import type { ControlDb } from "@server/common/control-db/client";
import { createStagingGrantQueries } from "@server/common/control-db/queries/staging-grants";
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
import type { Hono } from "hono";
import type { ApiEnvironment } from "../app";
import type { Env } from "../env";
import type { StoreVerifiers } from "./index";
import {
  createBillingRoutes,
  createBillingWebhookRoutes,
} from "../routes/billing";
import { createPlanBypass } from "./plan-bypass";
import { createBillingService, type BillingService } from "./service";
import { stagingBypassOf } from "./staging-bypass";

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

/**
 * Mounts billing's routes on the public app: the signed-in ones behind the session middleware, and the stores' webhooks,
 * which carry no session and are each checked against the store's own signature (C129). The signed-in routes include
 * the staging plan bypass (C150), which exists only when this deployment is staging and lists phone numbers.
 */
export function mountBilling(
  app: r<Pick<Hono<ApiEnvironment>, "route">>,
  billing: r<BillingService>,
  db: ControlDb,
  clock: Clock,
  env: r<Pick<Env, "SENTRY_ENVIRONMENT" | "STAGING_PLAN_BYPASS_PHONES">>,
  logger: r<ReturnType<typeof createLogger>>,
): void {
  const bypass = createPlanBypass(
    stagingBypassOf(env),
    createStagingGrantQueries(db, clock),
    logger,
  );
  app.route("/v2/billing", createBillingRoutes(billing, bypass));
  app.route("/webhooks", createBillingWebhookRoutes(billing, logger));
}

/** No store is configured. */
export const NO_STORES: r<StoreVerifiers> = {
  apple: undefined,
  google: undefined,
  pubsub: undefined,
};
