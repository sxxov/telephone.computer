import {
  FailJob,
  type LeaseResult,
} from "@common/contracts/http/internal/jobs";
import type { ControlDb } from "@server/common/control-db/client";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { applyFail } from "../../commit/fail";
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
 * `POST /internal/v2/jobs/{id}/fail`: requeues a retryable failure with
 * backoff, or fails the job for good, recording the attempt's usage in the
 * same lease-guarded batch.
 */
export function failHandler(deps: r<InternalJobDeps>, control: ControlDb) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, FailJob);
    if (body instanceof Response) return body;
    const result = await applyFail(
      deps,
      control,
      leaseRef(context, body.leaseGeneration),
      body,
      context.req.raw.signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
