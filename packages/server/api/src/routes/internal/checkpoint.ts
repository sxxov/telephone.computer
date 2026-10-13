import {
  CheckpointJob,
  type InternalJobRefusal,
  type LeaseResult,
} from "@common/contracts/http/internal/jobs";
import type { ControlDb } from "@server/common/control-db/client";
import { historyWindowDone } from "@server/common/control-db/queries/history-status";
import type { Job } from "@server/common/control-db/queries/jobs";
import { HistoryPayload } from "@server/common/jobs/kinds";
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
const invalidRequest: r<InternalJobRefusal> = { kind: "invalid_request" };
type CheckpointBody = typeof CheckpointJob.infer;

/**
 * A history job's checkpoint past a window the device could not supply: the
 * window must be the job's and the checkpoint must name it. Null otherwise.
 */
function unavailableEffects(
  control: ControlDb,
  job: r<Job>,
  body: r<CheckpointBody>,
  now: number,
) {
  const index = body.unavailableWindow;
  if (job.kind !== "history" || index === undefined) return null;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = HistoryPayload.assert(JSON.parse(job.payload));
  if (
    index < payload.fromWindow ||
    index > payload.throughWindow ||
    !("lastWindowRef" in body.progress) ||
    body.progress.lastWindowRef !== String(index)
  )
    return null;
  return historyWindowDone(control, {
    runId: payload.historyRunId,
    windowIndex: index,
    outcome: "unavailable",
    now,
  });
}

/**
 * `POST /internal/v2/jobs/{id}/checkpoint`: records content-free progress
 * under the lease guard; a history job also records a window the device
 * could not supply as unavailable, in the same batch.
 */
export function checkpointHandler(
  deps: r<InternalJobDeps>,
  control: ControlDb,
) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, CheckpointJob);
    if (body instanceof Response) return body;
    const lease = leaseRef(context, body.leaseGeneration);
    const signal = context.req.raw.signal;
    let effects: ReturnType<typeof historyWindowDone> = [];
    if (body.unavailableWindow !== undefined) {
      const job = await deps.jobs.lease(lease, signal);
      if (job === null) return leaseAnswer(context, "lost", status);
      const marked = unavailableEffects(control, job, body, deps.clock.now());
      if (marked === null) return context.json(invalidRequest, 400);
      effects = marked;
    }
    const result = await deps.jobs.checkpoint(
      { ...lease, progress: body.progress, effects },
      signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
