import type { ControlDb } from "@server/common/control-db/client";
import {
  enqueueApplyOutbox,
  markOutboxPending,
} from "@server/common/control-db/queries/tenant-outbox";
import { SourceDeletePayload } from "@server/common/jobs/kinds";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import {
  checkSourceChange,
  planSourceDelete,
} from "@server/common/memory/source-change";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import {
  isReceiptConflict,
  readReceipt,
} from "@server/common/tenant-db/queries/receipts";
import { readSourceRevisions } from "@server/common/tenant-db/queries/source-changes";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import {
  awaitWriteSchema,
  requeueForMigration,
  type SchemaWait,
  type TenantPool,
} from "../commit/tenant";
import type { ControlHandler } from "../schedulers/control-jobs";

type SourceDeleteDeps = {
  pool: TenantPool;
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "prepare">;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  applyOutboxPriority: number;
  /** A delete for a tenant behind the write schema queues its migration and requeues. */
  schemaWait: SchemaWait;
};
type Plan = ReturnType<typeof planSourceDelete>;

/** Reads the delete's receipt and the message's stored revisions. */
async function readState(
  deps: r<SourceDeleteDeps>,
  payload: r<SourceDeletePayload>,
  plan: r<Plan>,
  signal: AbortSignal,
) {
  const read = await deps.pool.read(payload.tenantId, signal, async (db) => ({
    receipt: await readReceipt(db, plan.receiptKey),
    stored: await readSourceRevisions(db, payload),
  }));
  // Thrown, so the runner retries the job with backoff.
  if (read.kind !== "ready")
    throw new AppError("tenant_schema_unsupported", {});
  return read.value;
}

/** Writes the delete's tenant batch; a receipt already there means an earlier attempt wrote it. */
async function writeDelete(
  deps: r<SourceDeleteDeps>,
  payload: r<SourceDeletePayload>,
  plan: r<Plan>,
  signal: AbortSignal,
): Promise<number | "schema_migrating"> {
  const written = await deps.pool.write(
    payload.tenantId,
    signal,
    async (_db, client) => {
      try {
        const results = await runTenantBatch(client, plan.statements);
        return results[plan.invalidationIndex]!.rowsAffected;
      } catch (error) {
        if (isReceiptConflict(error)) return 0;
        throw error;
      }
    },
  );
  if (written.kind === "schema_migrating") return written.kind;
  if (written.kind !== "ready")
    throw new AppError("tenant_schema_unsupported", {});
  return written.value;
}

/**
 * `source_delete` (target §4.3, C06, C33): invalidates every memory citing
 * the deleted message (`delete_message`) or its current revision
 * (`delete_part`) as `source_deleted`, writes their outbox rows and the
 * message's `deleted` tombstone in one tenant batch, and regenerates
 * nothing. The legacy rules refuse a delete of a deleted message
 * (`parent_deleted`) or one naming a replaced revision (`head_conflict`);
 * the receipt makes a retry after a crash a no-op.
 */
export function createSourceDeleteHandler(
  deps: r<SourceDeleteDeps>,
  control: ControlDb,
): ControlHandler {
  return async (job, signal) => {
    const payload = SourceDeletePayload.assert(JSON.parse(job.payload));
    const { tenantId } = payload;
    const now = deps.clock.now();
    const plan = planSourceDelete(payload, now, uuidv7());
    const fields = { jobId: job.id, tenantId };
    // Before the read, which names columns of the write schema.
    const writable = await awaitWriteSchema(
      deps.pool,
      deps.schemaWait,
      deps.logger,
      fields,
      signal,
    );
    if (writable.kind === "schema_migrating")
      return { kind: "requeue", retryAfterMs: deps.schemaWait.retryAfterMs };
    // Thrown, so the runner retries the job with backoff.
    if (writable.kind !== "ready") throw new AppError("tenant_unavailable", {});
    const state = await readState(deps, payload, plan, signal);
    const check =
      state.receipt === undefined
        ? checkSourceChange(state.stored, payload)
        : ({ kind: "apply" } as const);
    if (check.kind === "rejected") {
      deps.logger.info("source.delete_rejected", {
        jobId: job.id,
        tenantId,
        code: check.code,
      });
      return { kind: "failed", errorCode: check.code };
    }
    let invalidated = 0;
    if (state.receipt === undefined) {
      // Step 1 of target §5.4: mark before the outbox rows exist.
      await control.withWriteRetry(
        () => control.run(markOutboxPending(control, tenantId, now)),
        signal,
      );
      const written = await writeDelete(deps, payload, plan, signal);
      if (written === "schema_migrating")
        return requeueForMigration(
          deps.schemaWait,
          deps.logger,
          fields,
          signal,
        );
      invalidated = written;
    }
    deps.logger.info("source.deleted", {
      jobId: job.id,
      tenantId,
      kind: payload.change,
      count: invalidated,
    });
    const applyOutbox = deps.jobs.prepare({
      kind: "apply_outbox",
      idempotencyKey: `apply_outbox:${tenantId}:${uuidv7()}`,
      priority: deps.applyOutboxPriority,
      payload: { tenantId },
    });
    return {
      kind: "complete",
      resultSummary: { tenantId, invalidatedCount: invalidated },
      effects: [enqueueApplyOutbox(control, applyOutbox.job)],
    };
  };
}
