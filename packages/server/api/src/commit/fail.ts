import type {
  FailJob,
  LeaseResult,
} from "@common/contracts/http/internal/jobs";
import type { ControlDb } from "@server/common/control-db/client";
import { recordUsage } from "@server/common/control-db/queries/usage";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";

export type FailDeps = {
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "lease" | "fail">;
  clock: Clock;
};
type Lease = { jobId: string; owner: string; leaseGeneration: number };

/**
 * A worker's failure (target §5.1, §6.1): the attempt's usage so far is
 * upserted per (job, attempt, task) with the commit's running-total `max`, in
 * the lease-guarded batch that fails the job. A lost lease writes nothing,
 * and a total that a commit of the attempt already recorded is raised to the
 * failure's, never added again; a later attempt keeps rows of its own.
 */
export async function applyFail(
  deps: r<FailDeps>,
  control: ControlDb,
  lease: r<Lease>,
  body: r<FailJob>,
  signal: AbortSignal,
): Promise<LeaseResult> {
  let effects: ReturnType<typeof recordUsage> = [];
  if (body.usage.length > 0) {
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
      body.usage,
    );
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
