import {
  IssueStreamTicket,
  StreamTicketParams,
  type InvalidStreamTicketRequest,
  type IssueStreamTicketResult,
} from "@common/contracts/http/stream";
import type { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { randomBytes } from "node:crypto";
import type { ApiEnvironment } from "../app";

type TicketPolicy = {
  ttlMs: number;
  purgeLimit: number;
  /** Seconds a device waits before asking again while its job has no machine. */
  retryAfterSeconds: number;
};

const TicketAction = type({
  "+": "reject",
  params: StreamTicketParams,
  query: { "+": "reject" },
  body: IssueStreamTicket,
});
const invalidRequest: r<InvalidStreamTicketRequest> = {
  kind: "invalid_request",
};
const status = {
  issued: 201,
  worker_pending: 503,
  job_finished: 409,
  unknown_job: 404,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<IssueStreamTicketResult["kind"], ContentfulStatusCode>;
// 32 random bytes: a ticket cannot be guessed within its short lifetime.
const TICKET_BYTES = 32;

async function ticketInput(context: Context<ApiEnvironment>) {
  let body: unknown;
  try {
    const text = await context.req.text();
    body = text.length === 0 ? {} : JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const input = TicketAction({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors ? undefined : input;
}

/**
 * `POST /v2/jobs/{jobId}/stream-ticket`: a session's registered device gets a
 * single-use ticket for its own tenant's job, bound to the job's machine.
 */
export function createStreamTicketRoutes(
  tickets: ReturnType<typeof createStreamTicketQueries>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<TicketPolicy>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:jobId/stream-ticket", async (context) => {
    const input = await ticketInput(context);
    if (input === undefined) return context.json(invalidRequest, 400);
    const actor = context.get("actor");
    if (actor.deviceId === null) {
      const result: IssueStreamTicketResult = {
        kind: "device_registration_required",
      };
      return context.json(result, status[result.kind]);
    }
    const ticket = randomBytes(TICKET_BYTES).toString("base64url");
    const issued = await tickets.issue(
      {
        ticket,
        jobId: input.params.jobId,
        tenantId: actor.userId,
        deviceId: actor.deviceId,
        now: clock.now(),
        ttlMs: policy.ttlMs,
        purgeLimit: policy.purgeLimit,
      },
      context.req.raw.signal,
    );
    logger.info("stream.ticket_issue", {
      requestId: context.get("requestId"),
      jobId: input.params.jobId,
      deviceId: actor.deviceId,
      ...(issued.kind === "issued" ? { machineId: issued.machineId } : {}),
      state: issued.kind,
    });
    const result: IssueStreamTicketResult =
      issued.kind === "issued"
        ? { kind: "issued", ticket, expiresAt: issued.expiresAt }
        : issued;
    if (result.kind === "worker_pending")
      context.header("retry-after", String(policy.retryAfterSeconds));
    return context.json(result, status[result.kind]);
  });
  return routes;
}
