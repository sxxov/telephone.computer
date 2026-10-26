import type {
  FailJob,
  LeaseResult,
} from "@common/contracts/http/internal/jobs";
import type { ControlDb } from "@server/common/control-db/client";
import { recordUsage } from "@server/common/control-db/queries/usage";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { LLM_SPEND_LIMIT_RETRY_MS } from "../limits";

export type FailDeps = {
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "lease" | "fail" | "defer">;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
  /** Counts the spend-limit refusals workers report. */
  spendLimited: Readonly<
    ReturnType<ReturnType<typeof createRegistry>["counter"]>
  >;
};
type Lease = { jobId: string; owner: string; leaseGeneration: number };
type Usage = FailJob["usage"];

/**
 * A refused attempt that spent nothing leaves no ledger row: a limit that stands for days refuses each job once
 * per `LLM_SPEND_LIMIT_RETRY_MS`, and a zero row per attempt would grow the ledger by that much for nothing. Usage
 * the attempt did spend (an earlier call that was answered), or may have spent (unknown), is kept.
 */
function spentUsage(usage: r<Usage>): Usage {
  return usage.filter(
    (total) =>
      !total.usageKnown ||
      total.costMicros > 0 ||
      total.inputTokens > 0 ||
      total.outputTokens > 0 ||
      total.reasoningTokens > 0 ||
      total.cachedTokens > 0,
  );
}

/**
 * A worker's failure (target §5.1, §6.1): the attempt's usage so far is
 * upserted per (job, attempt, task) with the commit's running-total `max`, in
 * the lease-guarded batch that fails the job. A lost lease writes nothing,
 * and a total that a commit of the attempt already recorded is raised to the
 * failure's, never added again; a later attempt keeps rows of its own.
 *
 * A `spend_limited` failure is no failure of the job (C141, C143): OpenAI
 * refused a call for the project's spend limit. The same batch puts the job
 * back to run after `LLM_SPEND_LIMIT_RETRY_MS` (see `deferJob`), so the work
 * resumes within a delay of the limit being raised; nothing else records the
 * refusal.
 */
export async function applyFail(
  deps: r<FailDeps>,
  control: ControlDb,
  lease: r<Lease>,
  body: r<FailJob>,
  signal: AbortSignal,
): Promise<LeaseResult> {
  const deferred = body.errorCode === "spend_limited";
  const usage = deferred ? spentUsage(body.usage) : body.usage;
  let effects: ReturnType<typeof recordUsage> = [];
  if (usage.length > 0) {
    // The lease names one claim, so the attempt read here is the one the guarded batch fails.
    const job = await deps.jobs.lease(lease, signal);
    if (job === null) return { kind: "lost" };
    effects = recordUsage(
      control,
      {
        jobId: job.id,
        groupId: job.group_id,
        tenantId: job.tenant_id,
        attempt: job.attempt,
        now: deps.clock.now(),
      },
      usage,
    );
  }
  if (deferred) {
    const result = await deps.jobs.defer(
      { ...lease, retryAfterMs: LLM_SPEND_LIMIT_RETRY_MS, effects },
      signal,
    );
    if (result.kind === "ok") {
      deps.spendLimited.inc();
      deps.logger.warn("llm.spend_limit_reported", {
        jobId: lease.jobId,
        state: "deferred",
      });
    }
    return result;
  }
  return deps.jobs.fail(
    {
      ...lease,
      retryable: body.retryable,
      errorCode: body.errorCode,
      effects,
    },
    signal,
  );
}
