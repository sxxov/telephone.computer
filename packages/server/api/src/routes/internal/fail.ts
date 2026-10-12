import {
  FailJob,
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

/** `POST /internal/v2/jobs/{id}/fail`: requeues a retryable failure with backoff, or fails the job for good. */
export function failHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, FailJob);
    if (body instanceof Response) return body;
    const result = await deps.jobs.fail(
      {
        ...leaseRef(context, body.leaseGeneration),
        retryable: body.retryable,
        errorCode: body.errorCode,
      },
      context.req.raw.signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
