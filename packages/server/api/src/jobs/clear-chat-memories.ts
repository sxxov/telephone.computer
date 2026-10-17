import type { ControlDb } from "@server/common/control-db/client";
import { memoriesClearedStatements } from "@server/common/control-db/queries/changes";
import {
  enqueueApplyOutbox,
  markOutboxPending,
} from "@server/common/control-db/queries/tenant-outbox";
import {
  ClearChatMemoriesPayload,
  PagedProgress,
} from "@server/common/jobs/kinds";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import {
  invalidateByUser,
  readActiveChatMemoryIds,
} from "@server/common/tenant-db/queries/memory-actions";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import {
  awaitWriteSchema,
  requeueForMigration,
  type SchemaWait,
  type TenantPool,
} from "../commit/tenant";
import type { ControlHandler } from "../schedulers/control-jobs";

type ClearDeps = {
  pool: TenantPool;
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "prepare">;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  /** Memories invalidated per claim and per tenant batch. */
  batchSize: number;
  applyOutboxPriority: number;
  /** A tenant behind the write schema cannot take `user_deleted` yet: its migration is queued and the job requeues. */
  schemaWait: SchemaWait;
};

/**
 * `clear_chat_memories` (P3-17, target §4.3's shape for a control job): one
 * claim reads the next page of the chat's active memories after the last id
 * the job finished, writes their `user_deleted` invalidations and outbox rows
 * in one tenant batch, queues `apply_outbox` with the page's yield, or
 * completes after a short page. Invalidated memories leave the active
 * projection, so a crash between the batch and its checkpoint repeats only a
 * read that skips them: every memory is invalidated once and no batch
 * outlives a lease. Memories stay immutable; the content never enters the job.
 */
export function createClearChatMemoriesHandler(
  deps: r<ClearDeps>,
  control: ControlDb,
): ControlHandler {
  return async (job, signal) => {
    const started = deps.clock.now();
    const { tenantId, chatKey } = ClearChatMemoriesPayload.assert(
      JSON.parse(job.payload),
    );
    const fields = { jobId: job.id, tenantId };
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
    const progress = PagedProgress.assert(JSON.parse(job.progress));
    const read = await deps.pool.read(tenantId, signal, (db) =>
      readActiveChatMemoryIds(db, {
        chatKey,
        afterId: progress.lastId ?? "",
        limit: deps.batchSize,
      }),
    );
    if (read.kind !== "ready")
      throw new AppError("tenant_schema_unsupported", {});
    const ids = read.value;
    const cleared = (progress.processedCount ?? 0) + ids.length;
    const now = deps.clock.now();
    // The clear's end, written with its completion and with nothing else: a yield or a failure tells nobody.
    const ended = () =>
      memoriesClearedStatements({ tenantId, chatKey, now }).map((statement) =>
        statement.compile(control.db),
      );
    if (ids.length === 0)
      return {
        kind: "complete",
        resultSummary: { tenantId, invalidatedCount: cleared },
        effects: ended(),
      };
    // Step 1 of target §5.4: mark before the outbox rows exist.
    await control.withWriteRetry(
      () => control.run(markOutboxPending(control, tenantId, now)),
      signal,
    );
    const written = await deps.pool.write(tenantId, signal, (_db, client) =>
      runTenantBatch(client, invalidateByUser(uuidv7(), ids, now)),
    );
    if (written.kind === "schema_migrating")
      return requeueForMigration(deps.schemaWait, deps.logger, fields, signal);
    if (written.kind !== "ready")
      throw new AppError("tenant_schema_unsupported", {});
    deps.logger.info("memory.clear_batch", {
      ...fields,
      count: ids.length,
      durationMs: deps.clock.now() - started,
    });
    const applyOutbox = deps.jobs.prepare({
      kind: "apply_outbox",
      idempotencyKey: `apply_outbox:${tenantId}:${uuidv7()}`,
      priority: deps.applyOutboxPriority,
      payload: { tenantId },
    });
    const effects = [enqueueApplyOutbox(control, applyOutbox.job)];
    if (ids.length < deps.batchSize)
      return {
        kind: "complete",
        resultSummary: { tenantId, invalidatedCount: cleared },
        effects: [...effects, ...ended()],
      };
    return {
      kind: "yield",
      progress: { lastId: ids.at(-1)!, processedCount: cleared },
      effects,
    };
  };
}
