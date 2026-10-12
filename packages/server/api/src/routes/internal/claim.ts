import {
  ClaimJob,
  WorkerJobKind,
  type ClaimJobResult,
  type WindowDescriptor,
} from "@common/contracts/http/internal/jobs";
import type { Job } from "@server/common/control-db/queries/jobs";
import { WindowPayload } from "@server/common/jobs/kinds";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  workerBody,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";

const status = {
  claimed: 200,
  busy: 409,
  not_claimable: 409,
} satisfies Record<ClaimJobResult["kind"], ContentfulStatusCode>;

function windowOf(job: r<Job>): WindowDescriptor | undefined {
  if (job.kind !== "window") return undefined;
  // The payload was validated at enqueue; this re-reads the stored JSON column.
  const payload = WindowPayload.assert(JSON.parse(job.payload));
  return {
    chatKey: payload.chatKey,
    fromSeq: payload.fromSeq,
    throughSeq: payload.throughSeq,
    messageCount: payload.messageCount,
    digest: payload.digest,
  };
}

function claimed(job: r<Job>, deps: r<InternalJobDeps>): ClaimJobResult {
  // claimById leases worker kinds only; anything else is a broken invariant.
  const kind = WorkerJobKind.assert(job.kind);
  const window = windowOf(job);
  return {
    kind: "claimed",
    job: {
      id: job.id,
      kind,
      tenantId: job.tenant_id,
      attempt: job.attempt,
    },
    leaseGeneration: job.lease_generation,
    leaseMs: deps.leaseMs,
    deviceConnectTimeoutMs: deps.deviceConnectTimeoutMs,
    ...(window === undefined ? {} : { window }),
  };
}

/** `POST /internal/v2/jobs/{id}/claim`: the assigned machine leases its own job. */
export function claimHandler(deps: r<InternalJobDeps>) {
  return async (context: Context<WorkerEnvironment>) => {
    const body = await workerBody(context, ClaimJob);
    if (body instanceof Response) return body;
    const worker = context.get("worker");
    const result = await deps.jobs.claimById(
      {
        jobId: worker.jobId,
        machineId: worker.machineId,
        leaseMs: deps.leaseMs,
      },
      context.req.raw.signal,
    );
    const answer: ClaimJobResult =
      result.kind === "claimed"
        ? claimed(result.job, deps)
        : { kind: result.kind };
    return context.json(answer, status[answer.kind]);
  };
}
