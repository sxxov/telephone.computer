import {
  CompleteJob,
  type LeaseResult,
} from "@common/contracts/http/internal/jobs";
import type { ControlDb } from "@server/common/control-db/client";
import { recordUsage } from "@server/common/control-db/queries/usage";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  leaseAnswer,
  leaseRef,
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  ok: 200,
  lost: 409,
} satisfies Record<LeaseResult["kind"], ContentfulStatusCode>;

/**
 * `POST /internal/v2/jobs/{id}/complete`: ends a job that has nothing to
 * commit with a content-free summary. The attempt's usage, when the job paid
 * for model calls without committing (a `refine`, P3-07), is upserted per
 * (job, attempt, task) in the lease-guarded batch that completes it, as a
 * `fail` records it (target §6.1); a lost lease writes nothing.
 */
export function completeHandler(deps: r<InternalJobDeps>, control: ControlDb) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, CompleteJob);
    if (body instanceof Response) return body;
    const signal = context.req.raw.signal;
    const lease = leaseRef(context, body.leaseGeneration);
    let effects: ReturnType<typeof recordUsage> = [];
    if (body.usage !== undefined && body.usage.length > 0) {
      // The lease names one claim, so the attempt read here is the one the guarded batch completes.
      const job = await deps.jobs.lease(lease, signal);
      if (job === null) return leaseAnswer(context, "lost", status);
      effects = recordUsage(
        control,
        {
          jobId: job.id,
          groupId: job.group_id,
          tenantId: job.tenant_id,
          attempt: job.attempt,
          now: deps.clock.now(),
        },
        body.usage,
      );
    }
    const result = await deps.jobs.complete(
      { ...lease, resultSummary: body.resultSummary, effects },
      signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
