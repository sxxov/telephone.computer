import {
  InternalJobParams,
  type InternalJobRefusal,
} from "@common/contracts/http/internal/jobs";
import type { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import type { createMachineQueries } from "@server/common/control-db/queries/machines";
import type { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import type { createCapability } from "@server/common/jobs/capability";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type {
  GroupSearchContext,
  GroupSearchPolicy,
} from "@server/common/memory/search-group";
import type { OwnerSearchPolicy } from "@server/common/memory/search-owner";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { ArkErrors, type Type } from "arktype";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../../app";
import type { SchemaWait, TenantPool } from "../../commit/tenant";

export type WorkerEnvironment = {
  Variables: ApiEnvironment["Variables"] & {
    worker: { jobId: string; machineId: string };
  };
};

type Counter = ReturnType<ReturnType<typeof createRegistry>["counter"]>;

export type InternalJobDeps = {
  jobs: Pick<
    ReturnType<typeof createJobLifecycle>,
    | "claimById"
    | "heartbeat"
    | "checkpoint"
    | "complete"
    | "fail"
    | "defer"
    | "lease"
    | "prepare"
    | "yield"
    | "release"
  >;
  /** Owner tenant DBs: claims bump fences there, commits write results there. */
  pool: TenantPool;
  /** A claim or commit for a tenant behind the write schema queues its migration and answers 503. */
  schemaWait: SchemaWait;
  applyOutboxPriority: number;
  /** The embedding model and width commits must carry vectors for. */
  embedding: { model: string; dims: number };
  /** What committed windows' extraction left out: dropped memories by reason, skipped media, cut texts (P2-05). */
  extractionMetrics: {
    rejected: Counter;
    mediaSkipped: Counter;
    textTruncated: Counter;
  };
  /** Committed windows' replyability: targets by outcome, and answered ids that were dropped (P2-06). */
  replyabilityMetrics: { targets: Counter; rejectedIds: Counter };
  /** Generated options: targets by outcome, and valid options short of SUGGESTION_OPTIONS (P3-06). */
  suggestionMetrics: { targets: Counter; shortfall: Counter };
  /** Spend-limit refusals that workers reported (C141, C143). */
  spendLimited: Counter;
  /** Memory context: how many memories a call returns and how the owner search ranks them. */
  memoryContext: { k: number; search: OwnerSearchPolicy };
  /**
   * Group search: who may read which owners' chats, the fan-out's limits, its
   * deadline, how many memories it ranks and the suggestion context's byte budget.
   */
  groupSearch: {
    eligibility: GroupSearchContext["eligibility"];
    policy: GroupSearchPolicy;
    deadlineMs: number;
    k: number;
    contextBytes: number;
  };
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
const notAuthorized: r<InternalJobRefusal> = { kind: "not_authorized" };
const invalidRequest: r<InternalJobRefusal> = { kind: "invalid_request" };

/**
 * Whether a token refused for `jobId` is valid for the job its machine runs
 * now: an authenticated worker reaching for another job (and so possibly
 * another tenant), which is refused 403 rather than 401.
 */
async function forAnotherJob(
  deps: r<InternalJobDeps>,
  machines: Pick<ReturnType<typeof createMachineQueries>, "assignedJob">,
  token: string,
  jobId: string,
): Promise<boolean> {
  const machineId = deps.capability.machineOf(token);
  if (machineId === null) return false;
  const assigned = await machines.assignedJob(machineId);
  return (
    assigned !== null &&
    assigned !== jobId &&
    deps.capability.authenticate({ token, jobId: assigned }) === machineId
  );
}

/**
 * Authenticates the job capability once per request. The token names the
 * machine it was minted for; lease checks then bind the call to that machine.
 */
export function workerCapability(
  deps: r<InternalJobDeps>,
  machines: Pick<ReturnType<typeof createMachineQueries>, "assignedJob">,
) {
  return createMiddleware<WorkerEnvironment>(async (context, next) => {
    const params = InternalJobParams(context.req.param());
    const header = context.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const machineId =
      params instanceof ArkErrors
        ? null
        : deps.capability.authenticate({ token, jobId: params.jobId });
    if (params instanceof ArkErrors || machineId === null) {
      const elsewhere =
        !(params instanceof ArkErrors) &&
        (await forAnotherJob(deps, machines, token, params.jobId));
      deps.logger.warn("job.capability_refused", {
        requestId: context.get("requestId"),
        state: elsewhere ? "another_job" : "invalid",
      });
      return elsewhere
        ? context.json(notAuthorized, 403)
        : context.json(unauthorized, 401);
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
