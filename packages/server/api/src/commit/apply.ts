import {
  COMMIT_RESULT_DOMAIN,
  commitResultValue,
  type CommitJob,
  type SourceChangeRejection,
} from "@common/contracts/http/internal/commit";
import type { ControlDb } from "@server/common/control-db/client";
import type { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import type { Job } from "@server/common/control-db/queries/jobs";
import { chatIdentity } from "@server/common/control-db/queries/replyable-targets";
import { markOutboxPending } from "@server/common/control-db/queries/tenant-outbox";
import { HistoryPayload, WindowPayload } from "@server/common/jobs/kinds";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { planCommit } from "@server/common/memory/commit-plan";
import { decodeVector, usableVector } from "@server/common/memory/vectors";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { isStaleFence } from "@server/common/tenant-db/queries/fences";
import {
  isReceiptConflict,
  readReceipt,
} from "@server/common/tenant-db/queries/receipts";
import { isSourceChanged } from "@server/common/tenant-db/queries/source-changes";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { controlEffects, type CommitScope } from "./control-effects";
import {
  rememberEnd,
  rememberEndFromTenant,
  rememberRefOf,
  type RememberEnd,
} from "./remember";
import { commitEdit, refusedEdit, sameEdit } from "./source-change";
import {
  awaitWriteSchema,
  onTenant,
  onTenantWrite,
  type SchemaWait,
  type TenantPool,
} from "./tenant";

export type CommitDeps = {
  pool: TenantPool;
  jobs: Pick<
    ReturnType<typeof createJobLifecycle>,
    "lease" | "complete" | "checkpoint" | "prepare"
  >;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  applyOutboxPriority: number;
  /** The embedding model and width the API indexes memories with. */
  embedding: { model: string; dims: number };
  history: Pick<ReturnType<typeof createHistoryStatusQueries>, "windowIndex">;
  /** A commit to a tenant behind the write schema queues its migration and answers `schema_migrating`. */
  schemaWait: SchemaWait;
};
export type CommitOutcome =
  | {
      kind:
        | "committed"
        | "already_committed"
        | "stale_fence"
        | "lost"
        | "tenant_unavailable"
        | "schema_migrating"
        | "invalid_request"
        | "source_changed";
    }
  | { kind: "source_rejected"; code: SourceChangeRejection };
type Lease = { jobId: string; owner: string; leaseGeneration: number };

const FENCING = new Set(["window", "history", "source_change"]);

/** Whether the window a window job commits is the one it was enqueued with. */
function sameWindow(job: r<Job>, body: r<CommitJob>): boolean {
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = WindowPayload.assert(JSON.parse(job.payload));
  return (
    body.progress === undefined &&
    payload.fromSeq === body.windowRef.fromSeq &&
    payload.throughSeq === body.windowRef.throughSeq &&
    payload.messageCount === body.windowRef.messageCount &&
    payload.digest === body.windowRef.digest
  );
}

/**
 * Every new memory arrives with a usable vector of the current model and
 * width, so search never misses a committed memory. A worker on another
 * model (an old image during a deploy) is refused, and its job retried.
 */
function embedded(
  body: r<CommitJob>,
  expected: r<CommitDeps["embedding"]>,
): boolean {
  const embeddings = body.embeddings;
  return (
    embeddings === undefined ||
    (embeddings.model === expected.model &&
      embeddings.dims === expected.dims &&
      embeddings.vectors.every((vector) =>
        usableVector(decodeVector(vector), expected.dims),
      ))
  );
}

/** The commit belongs to its fencing job's chat and window, and its digest covers its results. */
function consistent(
  job: r<Job>,
  body: r<CommitJob>,
  embedding: r<CommitDeps["embedding"]>,
): boolean {
  if (!FENCING.has(job.kind) || job.chat_key !== body.windowRef.chatKey)
    return false;
  if (!embedded(body, embedding)) return false;
  if (job.kind === "window" && !sameWindow(job, body)) return false;
  if (!sameEdit(job, body)) return false;
  // Only a history job checkpoints, with its run's progress.
  if (
    body.progress !== undefined &&
    (job.kind !== "history" || !("windowsTotal" in body.progress))
  )
    return false;
  return (
    digest(COMMIT_RESULT_DOMAIN, commitResultValue(body)) === body.resultDigest
  );
}

/** The control batch: effects plus `complete` (or a history job's `checkpoint`) under the lease guard. */
async function settle(
  deps: r<CommitDeps>,
  control: ControlDb,
  scope: r<CommitScope>,
  body: r<CommitJob>,
  lease: r<Lease>,
  outcome: "committed" | "already_committed",
  signal: AbortSignal,
  outbox: r<{ remark: boolean; remember?: RememberEnd }> = { remark: false },
): Promise<CommitOutcome> {
  const applyOutbox = deps.jobs.prepare({
    kind: "apply_outbox",
    idempotencyKey: `apply_outbox:${scope.tenantId}:${uuidv7()}`,
    priority: deps.applyOutboxPriority,
    payload: { tenantId: scope.tenantId },
  });
  const effects = controlEffects(
    control,
    scope,
    body,
    {
      outcome,
      remarkOutbox: outbox.remark,
      ...(outbox.remember === undefined ? {} : { remember: outbox.remember }),
    },
    applyOutbox.job,
    deps.clock.now(),
  );
  const result =
    body.progress === undefined
      ? await deps.jobs.complete(
          {
            ...lease,
            resultSummary: {
              processedCount: body.sourceMessages.length,
              // A replay's counts describe results the receipt dropped, so only a commit records them.
              ...(outcome === "committed"
                ? { committedCount: body.memories.length, ...body.extraction }
                : {}),
            },
            effects,
          },
          signal,
        )
      : await deps.jobs.checkpoint(
          { ...lease, progress: body.progress, effects },
          signal,
        );
  // A lost lease after the tenant batch leaves the receipt; the job's retry replays into it.
  return { kind: result.kind === "ok" ? outcome : "lost" };
}

/** The tenant batch: guard, receipt, rows, outbox rows, guard removal (target §5.4 step 2). */
async function writeResults(
  deps: r<CommitDeps>,
  control: ControlDb,
  scope: r<CommitScope>,
  body: r<CommitJob>,
  signal: AbortSignal,
) {
  const edit = commitEdit(scope.job);
  const plan = planCommit({
    chatKey: scope.chatKey,
    results: body,
    now: deps.clock.now(),
    newId: uuidv7,
    ...(edit === undefined ? {} : { edit }),
  });
  // Step 1: mark before the outbox rows exist, so a crash after the batch still leaves the mark.
  if (plan.writesOutbox)
    await control.withWriteRetry(
      () =>
        control.run(
          markOutboxPending(control, scope.tenantId, deps.clock.now()),
        ),
      signal,
    );
  const written = await onTenantWrite(
    () =>
      deps.pool.write(scope.tenantId, signal, async (_db, client) => {
        try {
          await runTenantBatch(client, plan.statements);
          return "committed" as const;
        } catch (error) {
          if (isStaleFence(error)) return "stale_fence" as const;
          // A cited message was deleted or edited after the window was read (migration 0002).
          if (isSourceChanged(error)) return "source_changed" as const;
          // Another commit of the same extraction key won the race.
          if (isReceiptConflict(error)) return "already_committed" as const;
          throw error;
        }
      }),
    deps.schemaWait,
    deps.logger,
    { jobId: scope.job.id, tenantId: scope.tenantId },
    signal,
  );
  return {
    written,
    writesOutbox: plan.writesOutbox,
    memoryIds: plan.memoryIds,
  };
}

/**
 * A history job's commit names one of the job's windows, and its checkpoint
 * names the same window; null otherwise. Undefined for other kinds.
 */
async function historyWindow(
  deps: r<CommitDeps>,
  job: r<Job>,
  body: r<CommitJob>,
): Promise<CommitScope["history"] | null> {
  if (job.kind !== "history") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = HistoryPayload.assert(JSON.parse(job.payload));
  const index = await deps.history.windowIndex(
    payload.historyRunId,
    payload,
    body.windowRef,
  );
  if (
    index === null ||
    (body.progress !== undefined &&
      "lastWindowRef" in body.progress &&
      body.progress.lastWindowRef !== String(index))
  )
    return null;
  return { runId: payload.historyRunId, windowIndex: index };
}

async function scopeOf(
  deps: r<CommitDeps>,
  control: ControlDb,
  job: r<Job>,
  body: r<CommitJob>,
): Promise<CommitScope | null> {
  if (
    job.tenant_id === null ||
    job.chat_key === null ||
    !consistent(job, body, deps.embedding)
  )
    return null;
  const history = await historyWindow(deps, job, body);
  if (history === null) return null;
  const identity = await chatIdentity(control, job.tenant_id, job.chat_key);
  if (identity === null) return null;
  return {
    job,
    tenantId: job.tenant_id,
    chatKey: job.chat_key,
    ...identity,
    ...(history === undefined ? {} : { history }),
  };
}

/**
 * A commit whose extraction key has a receipt: its first commit stored the rows, so only the control batch
 * runs. A remember request's end is read from the memories that commit stored (their ids are not known here).
 */
async function settleReplay(
  deps: r<CommitDeps>,
  control: ControlDb,
  scope: r<CommitScope>,
  body: r<CommitJob>,
  lease: r<Lease>,
  signal: AbortSignal,
): Promise<CommitOutcome> {
  const remember = rememberRefOf(scope.job);
  const end =
    remember === undefined
      ? undefined
      : await rememberEndFromTenant(
          deps,
          {
            tenantId: scope.tenantId,
            chatKey: scope.chatKey,
            jobId: scope.job.id,
          },
          remember,
          body.extractionKey,
          signal,
        );
  // The tenant could not be read for the request's end: the job's retry replays again.
  if (end === null) return { kind: "tenant_unavailable" };
  return settle(
    deps,
    control,
    scope,
    body,
    lease,
    "already_committed",
    signal,
    {
      remark: false,
      ...(end === undefined ? {} : { remember: end }),
    },
  );
}

/**
 * Applies one window's results (target §5.4): the receipt decides. A commit
 * whose extraction key already has a receipt is `already_committed` whatever
 * its digest; it records the attempt's usage and ends the job, which also
 * repairs a crash between the tenant and the control batch.
 */
export async function applyCommit(
  deps: r<CommitDeps>,
  control: ControlDb,
  worker: r<{ jobId: string; machineId: string }>,
  body: r<CommitJob>,
  signal: AbortSignal,
): Promise<CommitOutcome> {
  const lease = {
    jobId: worker.jobId,
    owner: worker.machineId,
    leaseGeneration: body.leaseGeneration,
  };
  const job = await deps.jobs.lease(lease, signal);
  if (job === null) return { kind: "lost" };
  const scope = await scopeOf(deps, control, job, body);
  if (scope === null) return { kind: "invalid_request" };
  const fields = { jobId: job.id, tenantId: scope.tenantId };
  const writable = await awaitWriteSchema(
    deps.pool,
    deps.schemaWait,
    deps.logger,
    fields,
    signal,
  );
  if (writable.kind !== "ready") return writable;
  const read = await onTenant(
    () =>
      deps.pool.read(scope.tenantId, signal, async (db) => {
        const receipt = await readReceipt(db, body.extractionKey);
        return {
          receipt,
          // A replay settles whatever the edit rules say now.
          refused:
            receipt === undefined ? await refusedEdit(db, job, body) : null,
        };
      }),
    deps.logger,
    fields,
  );
  if (read.kind === "tenant_unavailable") return read;
  if (read.value.refused !== null)
    return { kind: "source_rejected", code: read.value.refused };
  if (read.value.receipt !== undefined)
    return settleReplay(deps, control, scope, body, lease, signal);
  const { written, writesOutbox, memoryIds } = await writeResults(
    deps,
    control,
    scope,
    body,
    signal,
  );
  if (written.kind !== "ready") return written;
  if (written.value === "stale_fence" || written.value === "source_changed")
    return { kind: written.value };
  if (written.value === "already_committed")
    return settleReplay(deps, control, scope, body, lease, signal);
  const remember = rememberRefOf(job);
  return settle(deps, control, scope, body, lease, written.value, signal, {
    remark: writesOutbox,
    ...(remember === undefined
      ? {}
      : { remember: rememberEnd(remember, body, memoryIds) }),
  });
}
