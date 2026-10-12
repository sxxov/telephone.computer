import {
  CompleteJob,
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

/** `POST /internal/v2/jobs/{id}/complete`: ends a job that has nothing to commit with a content-free summary. */
export function completeHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, CompleteJob);
    if (body instanceof Response) return body;
    const result = await deps.jobs.complete(
      {
        ...leaseRef(context, body.leaseGeneration),
        resultSummary: body.resultSummary,
      },
      context.req.raw.signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
