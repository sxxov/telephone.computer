import {
  ClaimJob,
  HistoryProgress,
  WorkerJobKind,
  type ClaimJobResult,
  type WindowDescriptor,
} from "@common/contracts/http/internal/jobs";
import type { Job } from "@server/common/control-db/queries/jobs";
import {
  HistoryPayload,
  RefinePayload,
  SourceChangePayload,
  SuggestPayload,
  WindowPayload,
} from "@server/common/jobs/kinds";
import { bumpFence } from "@server/common/tenant-db/queries/fences";
import { ArkErrors } from "arktype";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { rememberRefOf } from "../../commit/remember";
import { onTenantWrite } from "../../commit/tenant";
import {
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  claimed: 200,
  busy: 409,
  not_claimable: 409,
  tenant_unavailable: 503,
  schema_migrating: 503,
} satisfies Record<
  ClaimJobResult["kind"] | "tenant_unavailable" | "schema_migrating",
  ContentfulStatusCode
>;
const FENCING = new Set(["window", "history", "source_change"]);

/** The window a window job, or an edit's `source_change` job, streams. */
function windowOf(job: r<Job>): WindowDescriptor | undefined {
  if (job.kind !== "window" && job.kind !== "source_change") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const stored: unknown = JSON.parse(job.payload);
  const payload =
    job.kind === "window"
      ? WindowPayload.assert(stored)
      : SourceChangePayload.assert(stored);
  return {
    chatKey: payload.chatKey,
    fromSeq: payload.fromSeq,
    throughSeq: payload.throughSeq,
    messageCount: payload.messageCount,
    digest: payload.digest,
  };
}

/** A `suggest` job's target and the chat its requesting device streams. */
function suggestOf(job: r<Job>) {
  if (job.kind !== "suggest") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = SuggestPayload.assert(JSON.parse(job.payload));
  return {
    chatKey: payload.chatKey,
    targetKey: payload.targetKey,
    sourceMessageId: payload.sourceMessageId,
  };
}

/** A `refine` job's target, the chat its requesting device streams and the draft revision it revises. */
function refineOf(job: r<Job>) {
  if (job.kind !== "refine") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = RefinePayload.assert(JSON.parse(job.payload));
  return {
    chatKey: payload.chatKey,
    targetKey: payload.targetKey,
    sourceMessageId: payload.sourceMessageId,
    draftRevision: payload.draftRevision,
  };
}

type ClaimedHistory = NonNullable<
  Extract<ClaimJobResult, { kind: "claimed" }>["history"]
>;

/** A history job's windows and, on a retry, the checkpoint its worker resumes after. */
async function historyOf(
  job: r<Job>,
  deps: r<InternalJobDeps>,
): Promise<ClaimedHistory | undefined> {
  if (job.kind !== "history") return undefined;
  // The payload and progress were validated when written; this re-reads the stored JSON columns.
  const payload = HistoryPayload.assert(JSON.parse(job.payload));
  // A job without a checkpoint has the empty object; a history checkpoint has all four fields.
  const progress = HistoryProgress(JSON.parse(job.progress));
  const windows = await deps.history.windows(
    payload.historyRunId,
    payload.fromWindow,
    payload.throughWindow,
  );
  if (windows.length !== payload.throughWindow - payload.fromWindow + 1)
    throw new TypeError("A history job's windows belong to its run");
  return {
    runId: payload.historyRunId,
    chatKey: payload.chatKey,
    windows: windows.map((window) => ({
      index: window.window_index,
      fromSeq: window.from_seq,
      throughSeq: window.through_seq,
      messageCount: window.message_count,
      digest: window.digest,
    })),
    ...(progress instanceof ArkErrors ? {} : { progress }),
  };
}

function claimed(
  job: r<Job>,
  deps: r<InternalJobDeps>,
  fenceGeneration: number | undefined,
): ClaimJobResult {
  // claimById leases worker kinds only; anything else is a broken invariant.
  const kind = WorkerJobKind.assert(job.kind);
  const window = windowOf(job);
  const suggest = suggestOf(job);
  const refine = refineOf(job);
  const remember = rememberRefOf(job);
  return {
    kind: "claimed",
    job: {
      id: job.id,
      kind,
      tenantId: job.tenant_id,
      attempt: job.attempt,
      ...(job.group_id === null ? {} : { groupId: job.group_id }),
    },
    leaseGeneration: job.lease_generation,
    leaseMs: deps.leaseMs,
    deviceConnectTimeoutMs: deps.deviceConnectTimeoutMs,
    ...(window === undefined ? {} : { window }),
    ...(suggest === undefined ? {} : { suggest }),
    ...(refine === undefined ? {} : { refine }),
    ...(remember === undefined ? {} : { remember }),
    ...(fenceGeneration === undefined ? {} : { fenceGeneration }),
  };
}

/**
 * A fencing job's claim bumps its chat's write fence in the owner's tenant,
 * after the control-DB lease, so an older claimant's commit is refused.
 * `suggest` and `refine` write no tenant rows and take no fence.
 */
async function fenceOf(
  job: r<Job>,
  deps: r<InternalJobDeps>,
  signal: AbortSignal,
) {
  if (!FENCING.has(job.kind))
    return { kind: "ready" as const, value: undefined };
  const { tenant_id: tenantId, chat_key: chatKey } = job;
  if (tenantId === null || chatKey === null)
    throw new TypeError("A fencing job names its tenant and chat");
  return onTenantWrite(
    () =>
      deps.pool.write(tenantId, signal, (_db, client) =>
        bumpFence(client, chatKey),
      ),
    deps.schemaWait,
    deps.logger,
    { jobId: job.id, tenantId },
    signal,
  );
}

/**
 * A job whose tenant waits for its migration goes back to the queue with the
 * claim's attempt returned, to be assigned again once the migration has had
 * time to land.
 */
async function requeue(
  deps: r<InternalJobDeps>,
  job: r<Job>,
  signal: AbortSignal,
) {
  const released = await deps.jobs.release(
    {
      jobId: job.id,
      owner: job.lease_owner!,
      leaseGeneration: job.lease_generation,
      retryAfterMs: deps.schemaWait.retryAfterMs,
    },
    signal,
  );
  deps.logger.info("job.schema_wait", { jobId: job.id, state: released.kind });
}

/** `POST /internal/v2/jobs/{id}/claim`: the assigned machine leases its own job. */
export function claimHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, ClaimJob);
    if (body instanceof Response) return body;
    const worker = context.get("worker");
    const result = await deps.jobs.claimById(
      {
        jobId: worker.jobId,
        machineId: worker.machineId,
        leaseMs: deps.leaseMs,
      },
      context.req.raw.signal,
    );
    if (result.kind !== "claimed")
      return context.json({ kind: result.kind }, status[result.kind]);
    // Unreachable tenant: 503, and the lease lapses, so the job is retried. A tenant
    // behind the write schema: 503, and the job goes back to the queue unspent.
    const fence = await fenceOf(result.job, deps, context.req.raw.signal);
    if (fence.kind === "schema_migrating")
      await requeue(deps, result.job, context.req.raw.signal);
    if (fence.kind !== "ready") return context.json(fence, status[fence.kind]);
    const answer = claimed(result.job, deps, fence.value);
    const history = await historyOf(result.job, deps);
    if (history !== undefined && answer.kind === "claimed")
      answer.history = history;
    return context.json(answer, status[answer.kind]);
  };
}
