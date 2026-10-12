import {
  HeartbeatJob,
  type HeartbeatJobResult,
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
  yield: 200,
  lost: 409,
} satisfies Record<HeartbeatJobResult["kind"], ContentfulStatusCode>;

/** `POST /internal/v2/jobs/{id}/heartbeat`: renews the lease; `yield` asks a history job to stop after its window. */
export function heartbeatHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, HeartbeatJob);
    if (body instanceof Response) return body;
    const result = await deps.jobs.heartbeat(
      { ...leaseRef(context, body.leaseGeneration), leaseMs: deps.leaseMs },
      context.req.raw.signal,
    );
    return leaseAnswer(context, result.kind, status);
  };
}
