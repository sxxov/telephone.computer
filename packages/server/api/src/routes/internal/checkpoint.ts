import {
  CheckpointJob,
  type LeaseResult,
} from "@common/contracts/http/internal/jobs";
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

/** `POST /internal/v2/jobs/{id}/checkpoint`: records content-free progress under the lease guard. */
export function checkpointHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, CheckpointJob);
    if (body instanceof Response) return body;
    const result = await deps.jobs.checkpoint(
      { ...leaseRef(context, body.leaseGeneration), progress: body.progress },
      context.req.raw.signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
