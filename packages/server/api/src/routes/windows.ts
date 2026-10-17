import {
  EnqueueWindow,
  WindowParams,
  type EnqueueWindowResult,
  type InvalidWindowRequest,
} from "@common/contracts/http/windows";
import type { createWindowQueries } from "@server/common/control-db/queries/windows";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { refuseWhenReached, type LlmBudget } from "../llm-budget";
import { quotaRefusal, type WithQuotaRefused } from "../quota";

type WindowPolicy = {
  /** Assignment order for live windows; history jobs use a larger number (target §4.1). */
  priority: number;
  /** A window that carries a remember request goes before the live ones (P3-18). */
  rememberPriority: number;
  /** How long a remember request stays open. */
  rememberTtlMs: number;
  capacityRetryAfterSeconds: number;
};
type WindowJobs = Pick<
  ReturnType<typeof createJobLifecycle>,
  "prepare" | "notifyEnqueued"
>;

const WindowAction = type({
  "+": "reject",
  params: WindowParams,
  query: { "+": "reject" },
  body: EnqueueWindow,
});
const invalidRequest: r<InvalidWindowRequest> = { kind: "invalid_request" };
const status = {
  enqueued: 201,
  existing: 200,
  upload_lock_required: 409,
  not_entitled: 403,
  quota_exhausted: 429,
  capacity_exhausted: 503,
  remember_unavailable: 409,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<EnqueueWindowResult["kind"], ContentfulStatusCode>;

async function windowInput(context: Context<ApiEnvironment>) {
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const input = WindowAction({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors ? undefined : input;
}

/**
 * The job's key, priority and extra payload fields. A window that carries a remember request (P3-18) is
 * keyed by the request too, so the same messages asked about twice are two extractions, and names the
 * message the user asked to remember.
 */
function windowJob(
  input: r<EnqueueInput>,
  remember: r<{ sourceMessageId: string }> | undefined,
) {
  const { tenantId, chatKey, window } = input;
  if (remember === undefined || window.rememberRequestId === undefined)
    return {
      // One job per (tenant, chat, window digest); the key stays a bounded token.
      idempotencyKey: `window:${digest("window_job.v1", [tenantId, chatKey, window.digest])}`,
      priority: input.priority,
      extra: {},
    };
  return {
    idempotencyKey: `window:${digest("remember_window_job.v1", [tenantId, chatKey, window.rememberRequestId, window.digest])}`,
    priority: input.rememberPriority,
    extra: { rememberSourceMessageId: remember.sourceMessageId },
  };
}

type EnqueueInput = {
  tenantId: string;
  deviceId: string;
  chatKey: string;
  window: EnqueueWindow;
  priority: number;
  rememberPriority: number;
  rememberTtlMs: number;
  now: number;
};

/** Enqueues the window for the device; the job library logs and wakes the machine manager. */
async function enqueue(
  windows: ReturnType<typeof createWindowQueries>,
  jobs: r<WindowJobs>,
  input: r<EnqueueInput>,
  signal: AbortSignal,
) {
  const expiresBefore = input.now - input.rememberTtlMs;
  const requestId = input.window.rememberRequestId;
  const remember =
    requestId === undefined
      ? undefined
      : await windows.openRemember({
          requestId,
          userId: input.tenantId,
          chatKey: input.chatKey,
          expiresBefore,
        });
  if (remember === null) return { kind: "remember_unavailable" as const };
  const job = windowJob(input, remember);
  const prepared = jobs.prepare({
    kind: "window",
    idempotencyKey: job.idempotencyKey,
    priority: job.priority,
    // The enqueue batch sets the lock generation the device holds and the funding group.
    payload: {
      tenantId: input.tenantId,
      chatKey: input.chatKey,
      ...input.window,
      ...job.extra,
      uploadLockGeneration: 0,
    },
  });
  const result = await windows.enqueue(
    {
      prepared,
      deviceId: input.deviceId,
      messages: input.window.messageCount,
      now: input.now,
      ...(requestId === undefined
        ? {}
        : { remember: { requestId, expiresBefore } }),
    },
    signal,
  );
  if (result.kind === "enqueued" || result.kind === "existing")
    jobs.notifyEnqueued(prepared, {
      kind: result.kind === "enqueued" ? "enqueued" : "duplicate",
      jobId: result.jobId,
    });
  else if (result.kind === "capacity_exhausted")
    jobs.notifyEnqueued(prepared, { kind: "capacity_exhausted" });
  return result;
}

/**
 * `POST /v2/chats/{chatKey}/windows`: the device holding the chat's upload
 * lock enqueues a live window's content-free descriptor as a `window` job.
 */
export function createWindowRoutes(
  windows: ReturnType<typeof createWindowQueries>,
  jobs: r<WindowJobs>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<WindowPolicy>,
  budget: r<LlmBudget>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:chatKey/windows", async (context) => {
    const input = await windowInput(context);
    if (input === undefined) return context.json(invalidRequest, 400);
    // A window is extracted by a paid worker job: the month's budget decides before anything is accepted.
    const refused = await refuseWhenReached(context, budget);
    if (refused !== undefined) return refused;
    const actor = context.get("actor");
    const result: WithQuotaRefused<EnqueueWindowResult> =
      actor.deviceId === null
        ? { kind: "device_registration_required" }
        : await enqueue(
            windows,
            jobs,
            {
              tenantId: actor.userId,
              deviceId: actor.deviceId,
              chatKey: input.params.chatKey,
              window: input.body,
              priority: policy.priority,
              rememberPriority: policy.rememberPriority,
              rememberTtlMs: policy.rememberTtlMs,
              now: clock.now(),
            },
            context.req.raw.signal,
          );
    logger.info("window.enqueue", {
      requestId: context.get("requestId"),
      state: result.kind,
      ...("jobId" in result ? { jobId: result.jobId } : {}),
    });
    if (result.kind === "quota_exhausted")
      return quotaRefusal(context, result, clock.now());
    if (result.kind === "capacity_exhausted")
      context.header("retry-after", String(policy.capacityRetryAfterSeconds));
    return context.json(result, status[result.kind]);
  });
  return routes;
}
