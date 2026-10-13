import type { ControlDb } from "@server/common/control-db/client";
import {
  clearOutboxPending,
  enqueueApplyOutbox,
  invalidateCachedMemories,
  readOutboxPending,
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
import type { TenantPool } from "../commit/tenant";
import type { ControlHandler } from "../schedulers/control-jobs";

type ApplyOutboxDeps = {
  pool: TenantPool;
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "prepare">;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  batchSize: number;
  priority: number;
};

/**
 * `apply_outbox` (target §5.4 step 4, §5.5): applies one page of a tenant's
 * outbox rows to the control DB's caches, deletes them from the tenant, then
 * clears the tenant's mark at the `pending_seq` it read, or requeues itself
 * while rows remain. Each step is idempotent, so a crash between them only
 * repeats work. P3-06 adds the reaper's re-enqueue for marked tenants.
 */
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
              deps.jobs.prepare({
                kind: "apply_outbox",
                idempotencyKey: `apply_outbox:${tenantId}:${uuidv7()}`,
                priority: deps.priority,
                payload: { tenantId },
              }).job,
            ),
          ];
    return {
      kind: "complete",
      resultSummary: { tenantId, processedCount: rows.length },
      effects: next,
    };
  };
}
