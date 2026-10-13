import {
  YieldJob,
  type InternalJobRefusal,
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
const invalidRequest: r<InternalJobRefusal> = { kind: "invalid_request" };

/**
 * `POST /internal/v2/jobs/{id}/yield`: a history job that stopped after its
 * checkpoint goes back to the queue (or is cancelled with its run), so a
 * waiting live window, a paused run or another tenant goes first.
 */
export function yieldHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, YieldJob);
    if (body instanceof Response) return body;
    const lease = leaseRef(context, body.leaseGeneration);
    const signal = context.req.raw.signal;
    const job = await deps.jobs.lease(lease, signal);
    if (job === null) return leaseAnswer(context, "lost", status);
    if (job.kind !== "history") return context.json(invalidRequest, 400);
    const result = await deps.jobs.yield(lease, signal);
    return leaseAnswer(context, result.kind, status);
  };
}
