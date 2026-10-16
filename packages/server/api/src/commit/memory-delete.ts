import type { ControlDb } from "@server/common/control-db/client";
import {
  enqueueApplyOutbox,
  markOutboxPending,
} from "@server/common/control-db/queries/tenant-outbox";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import {
  invalidateByUser,
  memoryExists,
} from "@server/common/tenant-db/queries/memory-actions";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import {
  awaitWriteSchema,
  onTenant,
  onTenantWrite,
  type SchemaWait,
  type TenantPool,
} from "./tenant";

export type MemoryDeleteDeps = {
  pool: TenantPool;
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "prepare">;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
  applyOutboxPriority: number;
  /** A delete in a tenant behind the write schema queues its migration and answers 503. */
  schemaWait: SchemaWait;
};
type Delete = { tenantId: string; memoryId: string; requestId: string };

/**
 * The user's delete of one of their own memories (P3-17, target §5.4):
 * mark the tenant's outbox, write one `user_deleted` invalidation per cited
 * source with the memory's outbox row in one tenant batch, then queue
 * `apply_outbox`, which drops the suggestions citing it (§5.5). Nothing is
 * removed: the memory stays in history as invalidated. Only the user's own
 * tenant is opened, so another member's memory is `not_found`; a repeat
 * answers `deleted` and writes nothing new.
 */
export async function deleteMemory(
  deps: r<MemoryDeleteDeps>,
  control: ControlDb,
  request: r<Delete>,
  signal: AbortSignal,
): Promise<"deleted" | "not_found" | "tenant_unavailable"> {
  const { tenantId, memoryId, requestId } = request;
  const fields = { tenantId, requestId };
  // Before the read and the write: a tenant behind the write schema cannot take the new reason.
  const writable = await awaitWriteSchema(
    deps.pool,
    deps.schemaWait,
    deps.logger,
    fields,
    signal,
  );
  if (writable.kind !== "ready") return "tenant_unavailable";
  const found = await onTenant(
    () => deps.pool.read(tenantId, signal, (db) => memoryExists(db, memoryId)),
    deps.logger,
    fields,
  );
  if (found.kind !== "ready") return "tenant_unavailable";
  if (!found.value) return "not_found";
  const now = deps.clock.now();
  await control.withWriteRetry(
    () => control.run(markOutboxPending(control, tenantId, now)),
    signal,
  );
  const statements = invalidateByUser(uuidv7(), [memoryId], now);
  const written = await onTenantWrite(
    () =>
      deps.pool.write(tenantId, signal, (_db, client) =>
        runTenantBatch(client, statements),
      ),
    deps.schemaWait,
    deps.logger,
    fields,
    signal,
  );
  if (written.kind !== "ready") return "tenant_unavailable";
  const applyOutbox = deps.jobs.prepare({
    kind: "apply_outbox",
    idempotencyKey: `apply_outbox:${tenantId}:${uuidv7()}`,
    priority: deps.applyOutboxPriority,
    payload: { tenantId },
  });
  await control.withWriteRetry(
    () => control.run(enqueueApplyOutbox(control, applyOutbox.job)),
    signal,
  );
  deps.logger.info("memory.deleted", { requestId, tenantId });
  return "deleted";
}
