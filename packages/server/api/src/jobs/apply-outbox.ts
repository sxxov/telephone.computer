import type { ControlDb } from "@server/common/control-db/client";
import { sweepInvalidatedMemories } from "@server/common/control-db/queries/suggestion-cache";
import {
  clearOutboxPending,
  enqueueApplyOutbox,
  invalidateCachedMemories,
  readOutboxPending,
  strandedOutboxTenants,
} from "@server/common/control-db/queries/tenant-outbox";
import { ApplyOutboxPayload } from "@server/common/jobs/kinds";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import {
  deleteOutbox,
  readOutbox,
} from "@server/common/tenant-db/queries/outbox";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import {
  requeueForMigration,
  type SchemaWait,
  type TenantPool,
} from "../commit/tenant";
import type { ControlHandler } from "../schedulers/control-jobs";

type ApplyOutboxDeps = {
  pool: TenantPool;
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "prepare">;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  batchSize: number;
  priority: number;
  /** A tenant behind the write schema keeps its outbox rows until its queued migration lands; the job requeues. */
  schemaWait: SchemaWait;
};

/**
 * `apply_outbox` (target §5.4 step 4, §5.5): applies one page of a tenant's
 * outbox rows to the control DB's caches, deletes them from the tenant, then
 * clears the tenant's mark at the `pending_seq` it read, or requeues itself
 * while rows remain. Each step is idempotent, so a crash between them only
 * repeats work; the reaper re-enqueues it for a tenant left marked
 * (`createOutboxRepair`).
 */
function applyOutboxJob(
  jobs: r<Pick<ReturnType<typeof createJobLifecycle>, "prepare">>,
  tenantId: string,
  priority: number,
) {
  return jobs.prepare({
    kind: "apply_outbox",
    idempotencyKey: `apply_outbox:${tenantId}:${uuidv7()}`,
    priority,
    payload: { tenantId },
  }).job;
}

export function createApplyOutboxHandler(
  deps: r<ApplyOutboxDeps>,
  control: ControlDb,
): ControlHandler {
  return async (job, signal) => {
    const { tenantId } = ApplyOutboxPayload.assert(JSON.parse(job.payload));
    const pendingSeq = await readOutboxPending(control, tenantId);
    const page = await deps.pool.read(tenantId, signal, (db) =>
      readOutbox(db, deps.batchSize),
    );
    // Thrown, so the runner retries the job with backoff.
    if (page.kind !== "ready")
      throw new AppError("tenant_schema_unsupported", {});
    const rows = page.value;
    if (rows.length > 0) {
      const effects = invalidateCachedMemories(
        control,
        tenantId,
        rows.map((row) => row.memory_id),
        deps.clock.now(),
      );
      await control.withWriteRetry(() => control.batch(effects), signal);
      const deleted = await deps.pool.write(tenantId, signal, (_db, client) =>
        runTenantBatch(client, [deleteOutbox(rows.map((row) => row.id))]),
      );
      if (deleted.kind === "schema_migrating")
        return requeueForMigration(
          deps.schemaWait,
          deps.logger,
          { jobId: job.id, tenantId },
          signal,
        );
      if (deleted.kind !== "ready")
        throw new AppError("tenant_schema_unsupported", {});
    }
    deps.logger.info("outbox.applied", { tenantId, count: rows.length });
    const next =
      rows.length < deps.batchSize
        ? pendingSeq === null
          ? []
          : [clearOutboxPending(control, tenantId, pendingSeq)]
        : [
            enqueueApplyOutbox(
              control,
              applyOutboxJob(deps.jobs, tenantId, deps.priority),
            ),
          ];
    return {
      kind: "complete",
      resultSummary: { tenantId, processedCount: rows.length },
      effects: next,
    };
  };
}

type RepairPolicy = {
  /** A mark older than this has outlived its commit; its control batch was lost. */
  strandedAfterMs: number;
  /** Invalidation markers are kept this long (twice the longest lease, target §5.1). */
  markerRetentionMs: number;
  /** Tenants re-enqueued and markers swept per reaper sweep. */
  batchSize: number;
  priority: number;
};

/**
 * The reaper's outbox upkeep (target §5.4, §5.5): enqueues `apply_outbox`
 * for each tenant still marked with none queued or running, and sweeps
 * invalidation markers past their retention. Both are bounded per sweep;
 * later sweeps continue.
 */
export function createOutboxRepair(
  control: ControlDb,
  jobs: r<Pick<ReturnType<typeof createJobLifecycle>, "prepare">>,
  policy: r<RepairPolicy>,
) {
  return async (now: number, signal: AbortSignal) => {
    const tenants = await strandedOutboxTenants(
      control,
      now - policy.strandedAfterMs,
      policy.batchSize,
    );
    if (tenants.length > 0)
      await control.withWriteRetry(
        () =>
          control.batch(
            tenants.map((tenantId) =>
              enqueueApplyOutbox(
                control,
                applyOutboxJob(jobs, tenantId, policy.priority),
              ),
            ),
          ),
        signal,
      );
    const swept = await sweepInvalidatedMemories(
      control,
      { before: now - policy.markerRetentionMs, limit: policy.batchSize },
      signal,
    );
    return { requeued: tenants.length, swept };
  };
}
