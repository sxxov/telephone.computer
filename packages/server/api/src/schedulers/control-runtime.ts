import type { ControlDb } from "@server/common/control-db/client";
import { sweepChanges } from "@server/common/control-db/queries/changes";
import { sweepUsage } from "@server/common/control-db/queries/space-usage-sweep";
import { disposeDeletedGroups } from "@server/common/control-db/queries/group-deletion";
import { createJobQueries } from "@server/common/control-db/queries/jobs";
import {
  createKindRegistry,
  JOB_CLASSES,
  type ControlKind,
} from "@server/common/jobs/kinds";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { TenantDbEraser } from "@server/common/tenant-db/eraser";
import type { NotificationRelay } from "../adapters/notification-relay";
import { startControlJobs, type ControlHandler } from "./control-jobs";
import { createOutboxRepair } from "../jobs/apply-outbox";
import { JobSettlements } from "./job-settlements";
import {
  ACCOUNT_ERASURE_BATCH_SIZE,
  ACCOUNT_ERASURE_RETRY_MS,
  APPLY_OUTBOX_PRIORITY,
  BILLING_SWEEP_RETRY_MS,
  CHANGE_FEED_RETENTION_MS,
  CHANGE_FEED_SWEEP_BATCH_SIZE,
  FEED_DOORBELL_BATCH_SIZE,
  FEED_DOORBELL_MIN_INTERVAL_MS,
  GROUP_DISPOSAL_BATCH_SIZE,
  INVALIDATION_MARKER_LEASES,
  OUTBOX_REPAIR_BATCH_SIZE,
  OUTBOX_STRANDED_AFTER_MS,
  PUSH_REVOCATION_BATCH_SIZE,
  PUSH_REVOCATION_RETRY_MS,
} from "../limits";
import type { BillingService } from "../billing/service";
import { startAccountErasure } from "./account-erasure";
import { startBillingSweep } from "./billing-sweep";
import { startFeedDoorbells } from "./feed-doorbells";
import { startPushRevocations } from "./push-revocations";
import { startReaper } from "./reaper";
import type { FleetMigrationPolicy } from "./fleet-migrator";
import type { startJobTicks } from "./ticks";

export type ControlRuntimePolicy = {
  maxAttempts: number;
  controlLeaseMs: number;
  workerLeaseMs: number;
  concurrency: number;
  sweepMs: number;
  maxQueuedJobs: number;
  reapBatchSize: number;
  retryBaseMs: number;
  retryMaxMs: number;
  claimOffsetMax: number;
  random(): number;
};

class ControlRuntime {
  readonly jobs;
  /** Wakes requests that wait for a job this replica finishes (a new Space waits for its tenant database). */
  readonly settlements = new JobSettlements();
  readonly #db: ControlDb;
  readonly #clock: Clock;
  readonly #startTicks: r<typeof startJobTicks>;
  readonly #policy: r<ControlRuntimePolicy>;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #registry: ReturnType<typeof createRegistry>;
  readonly #signal = new AbortController();
  readonly #enqueued = new EventTarget();
  #ticks: ReturnType<typeof startJobTicks> | undefined;
  #runner: ReturnType<typeof startControlJobs> | undefined;
  #reaper: ReturnType<typeof startReaper> | undefined;
  #pushRevocations: ReturnType<typeof startPushRevocations> | undefined;
  #feedDoorbells: ReturnType<typeof startFeedDoorbells> | undefined;
  #accountErasure: ReturnType<typeof startAccountErasure> | undefined;
  #billingSweep: ReturnType<typeof startBillingSweep> | undefined;

  constructor(
    db: ControlDb,
    clock: Clock,
    startTicks: r<typeof startJobTicks>,
    policy: r<ControlRuntimePolicy>,
    logger: r<ReturnType<typeof createLogger>>,
    registry: ReturnType<typeof createRegistry>,
    fleetPolicy: r<FleetMigrationPolicy>,
  ) {
    this.#db = db;
    this.#clock = clock;
    this.#startTicks = startTicks;
    this.#policy = policy;
    this.#logger = logger;
    this.#registry = registry;
    const kinds = createKindRegistry(
      Object.fromEntries(
        Object.entries(JOB_CLASSES).map(([kind, jobClass]) => [
          kind,
          {
            maxAttempts: policy.maxAttempts,
            leaseMs:
              jobClass === "control"
                ? policy.controlLeaseMs
                : policy.workerLeaseMs,
          },
        ]),
      ),
    );
    this.jobs = createJobLifecycle(
      db,
      kinds,
      {
        limits: {
          maxQueuedJobs: policy.maxQueuedJobs,
          reapBatchSize: policy.reapBatchSize,
          retryBaseMs: policy.retryBaseMs,
          retryMaxMs: policy.retryMaxMs,
          claimOffsetMax: policy.claimOffsetMax,
          enqueueBatchSize: fleetPolicy.enqueueBatchSize,
          migrationConcurrency: fleetPolicy.concurrency,
        },
        random: policy.random,
        onEnqueued: () => this.#enqueued.dispatchEvent(new Event("enqueued")),
      },
      clock,
      logger,
    );
  }

  /**
   * Starts the handlers and sweeps, with the erasure of deleted accounts'
   * tenant databases (P3-15) and the billing sweep that lapses and expires
   * store-funded Spaces (P3-19); with a relay, also revokes revoked devices'
   * push registrations (M4b) and rings the devices of users whose change feed
   * moved (M4d).
   */
  start(
    handlers: ReadonlyMap<ControlKind, ControlHandler>,
    sweeps: r<{
      relay: NotificationRelay | undefined;
      eraser: TenantDbEraser;
      billing: BillingService;
    }>,
  ) {
    const { relay } = sweeps;
    this.#ticks = this.#startTicks(this.#policy.sweepMs, this.#signal.signal);
    this.#runner = startControlJobs({
      jobs: this.jobs,
      handlers,
      owner: uuidv7(),
      concurrency: this.#policy.concurrency,
      leaseMs: this.#policy.controlLeaseMs,
      clock: this.#clock,
      ticks: this.#ticks.events,
      enqueued: this.#enqueued,
      settlements: this.settlements,
      signal: this.#signal.signal,
      logger: this.#logger,
    });
    this.#reaper = startReaper({
      jobs: this.jobs,
      statistics: createJobQueries(this.#db).statistics,
      clock: this.#clock,
      registry: this.#registry,
      ticks: this.#ticks.events,
      signal: this.#signal.signal,
      logger: this.#logger,
      repair: createOutboxRepair(this.#db, this.jobs, {
        strandedAfterMs: OUTBOX_STRANDED_AFTER_MS,
        markerRetentionMs:
          INVALIDATION_MARKER_LEASES *
          Math.max(this.#policy.workerLeaseMs, this.#policy.controlLeaseMs),
        batchSize: OUTBOX_REPAIR_BATCH_SIZE,
        priority: APPLY_OUTBOX_PRIORITY,
      }),
      sweepChanges: (now, signal) =>
        sweepChanges(
          this.#db,
          {
            before: now - CHANGE_FEED_RETENTION_MS,
            limit: CHANGE_FEED_SWEEP_BATCH_SIZE,
          },
          signal,
        ),
      sweepUsage: (now, signal) => sweepUsage(this.#db, { now }, signal),
      disposeGroups: (now, signal) =>
        disposeDeletedGroups(
          this.#db,
          { now, limit: GROUP_DISPOSAL_BATCH_SIZE },
          signal,
        ),
    });
    this.#accountErasure = startAccountErasure({
      db: this.#db,
      eraser: sweeps.eraser,
      clock: this.#clock,
      registry: this.#registry,
      ticks: this.#ticks.events,
      signal: this.#signal.signal,
      logger: this.#logger,
      batchSize: ACCOUNT_ERASURE_BATCH_SIZE,
      relay: relay !== undefined,
      retryMs: ACCOUNT_ERASURE_RETRY_MS,
    });
    this.#startBillingSweep(sweeps.billing, this.#ticks.events);
    if (relay !== undefined) this.#startRelaySweeps(relay, this.#ticks.events);
    return {
      ticks: this.#ticks.events,
      signal: this.#signal.signal,
      enqueued: this.#enqueued,
    };
  }

  /** The sweep that asks the stores about lapsed subscriptions and expires Spaces (C38, P3-19). */
  #startBillingSweep(billing: r<BillingService>, ticks: EventTarget) {
    this.#billingSweep = startBillingSweep({
      billing,
      clock: this.#clock,
      ticks,
      signal: this.#signal.signal,
      logger: this.#logger,
      retryMs: BILLING_SWEEP_RETRY_MS,
    });
  }

  /** The sweeps that talk to the notification relay: device revocations (M4b) and feed doorbells (M4d). */
  #startRelaySweeps(relay: NotificationRelay, ticks: EventTarget) {
    this.#pushRevocations = startPushRevocations({
      db: this.#db,
      relay,
      clock: this.#clock,
      registry: this.#registry,
      ticks,
      signal: this.#signal.signal,
      logger: this.#logger,
      batchSize: PUSH_REVOCATION_BATCH_SIZE,
      retryMs: PUSH_REVOCATION_RETRY_MS,
    });
    this.#feedDoorbells = startFeedDoorbells({
      db: this.#db,
      relay,
      clock: this.#clock,
      registry: this.#registry,
      ticks,
      signal: this.#signal.signal,
      logger: this.#logger,
      batchSize: FEED_DOORBELL_BATCH_SIZE,
      minIntervalMs: FEED_DOORBELL_MIN_INTERVAL_MS,
    });
  }

  async stop(): Promise<void> {
    this.#ticks?.stop();
    this.#signal.abort(new AppError("shutdown", {}));
    const results = await Promise.allSettled([
      this.#runner?.stop(),
      this.#reaper?.stop(),
      this.#pushRevocations?.stop(),
      this.#feedDoorbells?.stop(),
      this.#accountErasure?.stop(),
      this.#billingSweep?.stop(),
    ]);
    for (const result of results) {
      if (result.status === "rejected") {
        throw new AppError("shutdown_failed", { cause: result.reason });
      }
    }
  }
}

export function createControlRuntime(
  db: ControlDb,
  clock: Clock,
  startTicks: r<typeof startJobTicks>,
  policy: r<ControlRuntimePolicy>,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  fleetPolicy: r<FleetMigrationPolicy>,
) {
  return new ControlRuntime(
    db,
    clock,
    startTicks,
    policy,
    logger,
    registry,
    fleetPolicy,
  );
}
