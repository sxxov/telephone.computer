import {
  RefineSuggestion,
  type InvalidRefineRequest,
  type RefineSuggestionResult,
} from "@common/contracts/http/refine";
import type { ControlDb } from "@server/common/control-db/client";
import { refineTarget } from "@server/common/control-db/queries/refine";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import type { ActorContext } from "../auth/actor";
import {
  budgetRefusal,
  type BudgetReached,
  type LlmBudget,
} from "../llm-budget";

type RefinePolicy = {
  /** Assignment order among `refine` jobs; the kind already goes before suggestions and history. */
  priority: number;
  capacityRetryAfterSeconds: number;
};
type RefineJobs = Pick<ReturnType<typeof createJobLifecycle>, "enqueue">;

const invalidRequest: r<InvalidRefineRequest> = { kind: "invalid_request" };
const status = {
  enqueued: 201,
  not_authorized: 403,
  not_replyable: 409,
  unknown_chat: 409,
  device_registration_required: 409,
  capacity_exhausted: 503,
} satisfies Record<RefineSuggestionResult["kind"], ContentfulStatusCode>;

async function refineInput(context: Context<ApiEnvironment>) {
  if (Object.keys(context.req.queries()).length !== 0) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const input = RefineSuggestion(body);
  return input instanceof ArkErrors ? undefined : input;
}

/**
 * Enqueues the caller's `refine` job once the refinement is authorized. Each
 * press of the wand is its own job: the draft and the instruction it revises
 * reach only its worker, so the API cannot tell two presses apart. A job
 * whose device never connects ends as `device_absent` without a model call.
 */
async function enqueue(
  control: ControlDb,
  jobs: r<RefineJobs>,
  policy: r<RefinePolicy>,
  actor: r<ActorContext>,
  request: r<RefineSuggestion>,
  budget: r<LlmBudget>,
  signal: AbortSignal,
): Promise<RefineSuggestionResult | BudgetReached> {
  if (actor.deviceId === null) return { kind: "device_registration_required" };
  const target = await refineTarget(control, {
    groupId: request.groupId,
    actor: actor.userId,
    chatKey: request.chatKey,
    targetKey: request.targetKey,
  });
  if (target.kind !== "target") return target;
  // Authorized, and about to start a paid job: the month's budget decides.
  const check = await budget.admit();
  if (check.kind === "reached") return check;
  const enqueued = await jobs.enqueue(
    {
      kind: "refine",
      idempotencyKey: `refine:${uuidv7()}`,
      priority: policy.priority,
      payload: {
        tenantId: actor.userId,
        chatKey: request.chatKey,
        groupId: request.groupId,
        targetKey: request.targetKey,
        sourceMessageId: target.sourceMessageId,
        draftRevision: request.draftRevision,
        requestingDeviceId: actor.deviceId,
      },
    },
    signal,
  );
  return enqueued.kind === "capacity_exhausted"
    ? { kind: "capacity_exhausted" }
    : { kind: "enqueued", jobId: enqueued.jobId };
}

/**
 * `POST /v2/suggestions/refine` (P3-07, target §4.2): the magic wand asks for
 * a `refine` job for the caller's device, authorized as a suggestion read is
 * (membership and the assignment of the target's chat, C45). The request is
 * content-free; the device streams the draft and the instruction to the
 * job's worker, and the revision comes back to that device only.
 */
export function createRefineRoutes(
  control: ControlDb,
  jobs: r<RefineJobs>,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<RefinePolicy>,
  budget: r<LlmBudget>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/refine", async (context) => {
    const started = performance.now();
    const input = await refineInput(context);
    if (input === undefined) return context.json(invalidRequest, 400);
    const result = await enqueue(
      control,
      jobs,
      policy,
      context.get("actor"),
      input,
      budget,
      context.req.raw.signal,
    );
    if (result.kind === "capacity_exhausted")
      context.header("retry-after", String(policy.capacityRetryAfterSeconds));
    logger.info("refine.enqueue", {
      requestId: context.get("requestId"),
      groupId: input.groupId,
      kind: result.kind,
      durationMs: Math.round(performance.now() - started),
      ...(result.kind === "enqueued" ? { jobId: result.jobId } : {}),
    });
    if (result.kind === "reached") return budgetRefusal(context, result);
    return context.json(result, status[result.kind]);
  });
  return routes;
}
