import {
  StreamTicket,
  StreamTicketParams,
  type JobStreamRefusal,
} from "@common/contracts/http/stream";
import type {
  createJobStreamQueries,
  StreamPlacement,
} from "@server/common/control-db/queries/job-streams";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { JobRouter } from "../adapters/fly-replay";
import type { ApiBindings, ApiEnvironment } from "../app";

/** Retry-After for a device waiting on its job's machine (target §4.1 step 5). */
export type StreamRetryPolicy = {
  /** Pool size: each full pool of queued jobs ahead adds `perPoolSeconds`. */
  maxMachines: number;
  /** A starting machine, and a job next in the queue. */
  startingSeconds: number;
  perPoolSeconds: number;
  maxSeconds: number;
};

const invalidRequest: r<JobStreamRefusal> = { kind: "invalid_request" };
const status = {
  queued: 503,
  worker_starting: 503,
  invalid_ticket: 403,
  job_finished: 409,
  upload_lock_required: 409,
  not_requesting_device: 403,
  invalid_request: 400,
} satisfies Record<JobStreamRefusal["kind"], ContentfulStatusCode>;

/** Seconds until a waiting device should ask again; longer for later queue positions. */
export function streamRetryAfter(
  waiting: r<
    { kind: "worker_starting" } | { kind: "queued"; position: number }
  >,
  policy: r<StreamRetryPolicy>,
): number {
  if (waiting.kind === "worker_starting") return policy.startingSeconds;
  const poolsAhead = Math.floor((waiting.position - 1) / policy.maxMachines);
  return Math.min(
    policy.maxSeconds,
    policy.startingSeconds + poolsAhead * policy.perPoolSeconds,
  );
}

/** The ticket from `Authorization: Bearer`, when the request is a bare WebSocket upgrade. */
function streamTicket(context: Context<ApiEnvironment>) {
  const params = StreamTicketParams(context.req.param());
  const header = context.req.header("authorization") ?? "";
  const ticket = header.startsWith("Bearer ") ? header.slice(7) : "";
  const upgrade = context.req.header("upgrade")?.toLowerCase() === "websocket";
  // A session cookie would be replayed to the worker with the request: refuse it.
  const credentials = context.req.header("cookie") !== undefined;
  const query = Object.keys(context.req.queries()).length > 0;
  if (
    params instanceof ArkErrors ||
    !StreamTicket.allows(ticket) ||
    !upgrade ||
    credentials ||
    query
  )
    return undefined;
  return { jobId: params.jobId, ticket };
}

function refusalOf(
  placement: r<Exclude<StreamPlacement, { kind: "routable" }>>,
): JobStreamRefusal {
  return placement.kind === "queued"
    ? { kind: "queued", position: placement.position }
    : { kind: placement.kind };
}

/**
 * `GET /v2/jobs/{jobId}/stream` on the public listener: a device's WebSocket
 * upgrade carrying only its stream ticket. A job running on its machine goes
 * to that machine through the router; otherwise the device learns why not
 * and, while the job waits for a machine, when to ask again. Mounted before
 * the session middleware: the route reads no session.
 */
export function createJobStreamRoutes(
  placements: ReturnType<typeof createJobStreamQueries>,
  router: JobRouter,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  retry: r<StreamRetryPolicy>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:jobId/stream", async (context) => {
    const requestId = context.get("requestId");
    const input = streamTicket(context);
    if (input === undefined) return context.json(invalidRequest, 400);
    const placement = await placements.route({ ...input, now: clock.now() });
    if (placement.kind === "routable") {
      // Absent when the app is called without a listener (no upgrade possible).
      const bindings: ApiBindings | undefined = context.env;
      const outcome = await router.route(
        context.req.raw,
        { jobId: input.jobId, machineId: placement.machineId },
        bindings?.upgrade,
      );
      if (outcome.kind === "routed") {
        logger.info("stream.routed", {
          requestId,
          jobId: input.jobId,
          deviceId: placement.deviceId,
          machineId: placement.machineId,
        });
        return outcome.response;
      }
    }
    const refusal: JobStreamRefusal =
      placement.kind === "routable"
        ? { kind: "worker_starting" }
        : refusalOf(placement);
    logger.info("stream.refused", {
      requestId,
      jobId: input.jobId,
      state: refusal.kind,
      ...(refusal.kind === "queued" ? { count: refusal.position } : {}),
    });
    if (refusal.kind === "queued" || refusal.kind === "worker_starting")
      context.header("retry-after", String(streamRetryAfter(refusal, retry)));
    return context.json(refusal, status[refusal.kind]);
  });
  return routes;
}
