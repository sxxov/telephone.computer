import type { RequestSourceChangeResult } from "@common/contracts/http/source-changes";
import type { ControlDb } from "@server/common/control-db/client";
import type { SourceChangeEnqueueResult } from "@server/common/control-db/queries/source-changes";
import {
  enqueueApplyOutbox,
  markOutboxPending,
} from "@server/common/control-db/queries/tenant-outbox";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import {
  checkSourceEdit,
  planSourceEdit,
} from "@server/common/memory/source-change";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import type { BudgetReached } from "../llm-budget";
import type { QuotaRefused } from "../quota";
import {
  isReceiptConflict,
  readReceipt,
} from "@server/common/tenant-db/queries/receipts";
import {
  readSourceRevisions,
  type SourceEdit,
} from "@server/common/tenant-db/queries/source-changes";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import {
  awaitWriteSchema,
  onTenant,
  onTenantWrite,
  type SchemaWait,
  type TenantPool,
} from "./tenant";

export type EditReportDeps = {
  pool: TenantPool;
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "prepare">;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  applyOutboxPriority: number;
  /** An edit to a tenant behind the write schema queues its migration and answers 503. */
  schemaWait: SchemaWait;
};
type Report = { tenantId: string; jobId?: string; edit: SourceEdit };
type Plan = ReturnType<typeof planSourceEdit>;
type EditAnswer = Extract<
  RequestSourceChangeResult,
  {
    kind:
      | "enqueued"
      | "existing"
      | "recorded"
      | "rejected"
      | "upload_lock_required"
      | "capacity_exhausted"
      | "tenant_unavailable";
  }
>;
/** What an edit's job enqueue answers: the queue's answer (which includes the Space's quota), or the month's budget refusing a paid job. */
type EditEnqueue = SourceChangeEnqueueResult | BudgetReached;

/** The edit's receipt and the message's revisions decide: a replay, a refusal, or the edit to apply. */
async function readEdit(
  deps: r<EditReportDeps>,
  input: r<{ report: Report; plan: Plan }>,
  signal: AbortSignal,
) {
  const { report, plan } = input;
  const read = await onTenant(
    () =>
      deps.pool.read(report.tenantId, signal, async (db) => {
        if ((await readReceipt(db, plan.receiptKey)) !== undefined)
          return { kind: "replay" as const };
        return checkSourceEdit(await readSourceRevisions(db, report.edit), {
          revision: report.edit.revision,
          revisionOrder: report.edit.revisionOrder,
        });
      }),
    deps.logger,
    { tenantId: report.tenantId },
  );
  if (read.kind === "tenant_unavailable") return read;
  const value = read.value;
  if (value.kind !== "rejected") return value;
  // A report carries no sent time, so only these two refuse it.
  if (value.code !== "stale_revision" && value.code !== "parent_deleted")
    throw new TypeError("An edit report is refused only as stale or deleted");
  return { kind: "rejected" as const, code: value.code };
}

/**
 * Applies the edit's tenant batch (target §5.4 steps 1–3): mark the tenant's
 * outbox, write the receipt, record the revision and invalidate the citing
 * memories with outbox rows, then queue `apply_outbox`. Returns how many
 * invalidations it wrote; a receipt already there means an earlier attempt
 * wrote them.
 */
async function invalidate(
  deps: r<EditReportDeps>,
  control: ControlDb,
  input: r<{ report: Report; plan: Plan }>,
  signal: AbortSignal,
) {
  const { tenantId } = input.report;
  const now = deps.clock.now();
  await control.withWriteRetry(
    () => control.run(markOutboxPending(control, tenantId, now)),
    signal,
  );
  const written = await onTenantWrite(
    () =>
      deps.pool.write(tenantId, signal, async (_db, client) => {
        try {
          const results = await runTenantBatch(client, input.plan.statements);
          return results[input.plan.invalidationIndex]!.rowsAffected;
        } catch (error) {
          if (isReceiptConflict(error)) return 0;
          throw error;
        }
      }),
    deps.schemaWait,
    deps.logger,
    {
      tenantId,
      ...(input.report.jobId === undefined
        ? {}
        : { jobId: input.report.jobId }),
    },
    signal,
  );
  if (written.kind !== "ready") return { kind: "tenant_unavailable" as const };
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
  deps.logger.info("source.edit_invalidated", {
    tenantId,
    count: written.value,
  });
  return { kind: "invalidated" as const };
}

/** The device's answer from its edit job's enqueue: `recorded` when no group funds one. */
function answer(
  enqueued: r<EditEnqueue>,
): EditAnswer | BudgetReached | QuotaRefused {
  if (enqueued.kind === "unfunded") return { kind: "recorded" };
  if (enqueued.kind === "reached" || enqueued.kind === "quota_exhausted")
    return enqueued;
  if (enqueued.kind === "enqueued" || enqueued.kind === "existing")
    return { kind: enqueued.kind, jobId: enqueued.jobId };
  return { kind: enqueued.kind };
}

/**
 * An edit report (P2-13, M11): the edit's rules first (`stale_revision`,
 * `parent_deleted`), then the funded `source_change` job (`enqueue`, which
 * checks the upload lock and cancels the message's older queued edits),
 * then, while the device holds the lock, the edit's invalidations, funded
 * or not and whatever the queue's capacity or the month's LLM budget (a
 * refused job is asked for again, and the replay then invalidates nothing).
 * The worker job regenerates later, when a group funds it.
 */
export async function reportEdit(
  deps: r<EditReportDeps>,
  control: ControlDb,
  report: r<{ tenantId: string; edit: SourceEdit }>,
  enqueue: () => Promise<EditEnqueue>,
  signal: AbortSignal,
): Promise<EditAnswer | BudgetReached | QuotaRefused> {
  const plan = planSourceEdit(report.edit, deps.clock.now(), uuidv7());
  // The device retries after `Retry-After`, by when the queued migration has usually landed.
  const writable = await awaitWriteSchema(
    deps.pool,
    deps.schemaWait,
    deps.logger,
    { tenantId: report.tenantId },
    signal,
  );
  if (writable.kind !== "ready") return { kind: "tenant_unavailable" };
  const state = await readEdit(deps, { report, plan }, signal);
  if (state.kind === "tenant_unavailable" || state.kind === "rejected")
    return state;
  const enqueued = await enqueue();
  if (enqueued.kind === "upload_lock_required" || state.kind === "replay")
    return answer(enqueued);
  const jobId = "jobId" in enqueued ? enqueued.jobId : undefined;
  const invalidated = await invalidate(
    deps,
    control,
    { report: { ...report, ...(jobId === undefined ? {} : { jobId }) }, plan },
    signal,
  );
  return invalidated.kind === "tenant_unavailable"
    ? invalidated
    : answer(enqueued);
}
