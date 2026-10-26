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
import { budgetRefusal, type LlmBudget } from "../llm-budget";
import { historyPausedRefusal } from "../quota";
import { streamRetryAfter, type StreamRetryPolicy } from "./job-stream";

type TicketPolicy = {
  ttlMs: number;
  purgeLimit: number;
  /** When a device whose job has no machine yet asks again. */
  retry: StreamRetryPolicy;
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
  queued: 503,
  history_paused: 409,
  llm_budget_reached: 503,
  job_finished: 409,
  unknown_job: 404,
  upload_lock_required: 409,
  not_requesting_device: 403,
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
 * single-use ticket for its own tenant's job, bound to the job's machine,
 * when it may stream that job: it holds the chat's upload lock at the job's
 * generation (`window`, `history`, `source_change`) or asked for the job
 * (`suggest`, `refine`).
 */
export function createStreamTicketRoutes(
  tickets: ReturnType<typeof createStreamTicketQueries>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<TicketPolicy>,
  /** OpenAI's spend limit (C141): a job waiting for a machine while it holds is told so, not `queued`. */
  budget: r<Pick<LlmBudget, "admit">>,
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
    // A history job its Space or member holds back waits for the change feed, not for a machine (BP-04).
    if (issued.kind === "history_paused")
      return historyPausedRefusal(context, issued, clock.now());
    // The API gives no job a machine while the limit holds, so a queued job waits for the hold's end, not for a
    // place in the queue, and the device does not count tries against it (C141).
    if (issued.kind === "queued") {
      const check = await budget.admit();
      if (check.kind === "reached") return budgetRefusal(context, check);
    }
    const result: IssueStreamTicketResult =
      issued.kind === "issued"
        ? { kind: "issued", ticket, expiresAt: issued.expiresAt }
        : issued;
    if (result.kind === "queued")
      context.header(
        "retry-after",
        String(streamRetryAfter(result, policy.retry)),
      );
    return context.json(result, status[result.kind]);
  });
  return routes;
}
