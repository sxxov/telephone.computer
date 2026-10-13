import {
  InternalJobParams,
  type InternalJobRefusal,
} from "@common/contracts/http/internal/jobs";
import type { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import type { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import type { createCapability } from "@server/common/jobs/capability";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type Type } from "arktype";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../../app";
import type { TenantPool } from "../../commit/tenant";

export type WorkerEnvironment = {
  Variables: ApiEnvironment["Variables"] & {
    worker: { jobId: string; machineId: string };
  };
};

export type InternalJobDeps = {
  jobs: Pick<
    ReturnType<typeof createJobLifecycle>,
    | "claimById"
    | "heartbeat"
    | "checkpoint"
    | "complete"
    | "fail"
    | "lease"
    | "prepare"
    | "yield"
  >;
  /** Owner tenant DBs: claims bump fences there, commits write results there. */
  pool: TenantPool;
  applyOutboxPriority: number;
  /** The embedding model and width commits must carry vectors for. */
  embedding: { model: string; dims: number };
  tickets: ReturnType<typeof createStreamTicketQueries>;
  /** History runs' windows: a history job's claim names them, its commits and checkpoints mark them. */
  history: ReturnType<typeof createHistoryStatusQueries>;
  capability: ReturnType<typeof createCapability>;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  /** The worker job lease length; heartbeats renew it. */
  leaseMs: number;
  deviceConnectTimeoutMs: number;
};

const unauthorized: r<InternalJobRefusal> = { kind: "unauthorized" };
const invalidRequest: r<InternalJobRefusal> = { kind: "invalid_request" };

/**
 * Authenticates the job capability once per request. The token names the
 * machine it was minted for; lease checks then bind the call to that machine.
 */
export function workerCapability(deps: r<InternalJobDeps>) {
  return createMiddleware<WorkerEnvironment>(async (context, next) => {
    const params = InternalJobParams(context.req.param());
    const header = context.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const machineId =
      params instanceof ArkErrors
        ? null
        : deps.capability.authenticate({ token, jobId: params.jobId });
    if (params instanceof ArkErrors || machineId === null) {
      deps.logger.warn("job.capability_refused", {
        requestId: context.get("requestId"),
      });
      return context.json(unauthorized, 401);
    }
    context.set("worker", { jobId: params.jobId, machineId });
    await next();
  });
}

/** Parses the one JSON body a worker call carries; anything else is invalid_request. */
export async function workerBody<S extends Type>(
  context: Context<WorkerEnvironment>,
  schema: S,
): Promise<S["infer"] | Response> {
  if (Object.keys(context.req.queries()).length > 0)
    return context.json(invalidRequest, 400);
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return context.json(invalidRequest, 400);
    throw error;
  }
  const parsed = schema(body);
  return parsed instanceof ArkErrors
    ? context.json(invalidRequest, 400)
    : parsed;
}

/** Answers a lease call through its route's status table. */
export function leaseAnswer<K extends string>(
  context: Context<WorkerEnvironment>,
  kind: K,
  status: Readonly<Record<K, ContentfulStatusCode>>,
): Response {
  return context.json({ kind }, status[kind]);
}

export function leaseRef(
  context: Context<WorkerEnvironment>,
  leaseGeneration: number,
) {
  const worker = context.get("worker");
  return { jobId: worker.jobId, owner: worker.machineId, leaseGeneration };
}
