import {
  ControlHistoryRun,
  HistoryParams,
  HistoryRunParams,
  HistoryStatusQuery,
  StartHistoryRun,
  type ControlHistoryRunResult,
  type HistoryStatus,
  type InvalidHistoryRequest,
  type StartHistoryRunResult,
} from "@common/contracts/http/history";
import {
  HISTORY_STATUS_PAGE_MAX,
  MAX_HISTORY_JOB_WINDOWS,
} from "@common/contracts/limits";
import type { createHistoryRunQueries } from "@server/common/control-db/queries/history-runs";
import type { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { refuseWhenReached, type LlmBudget } from "../llm-budget";
import {
  historyPausedRefusal,
  quotaRefusal,
  type WithHistoryRefusals,
} from "../quota";
import { planHistoryJobs } from "./history-plan";

type HistoryJobs = Pick<
  ReturnType<typeof createJobLifecycle>,
  "prepare" | "notifyEnqueued"
>;
type HistoryQueries = {
  runs: ReturnType<typeof createHistoryRunQueries>;
  status: ReturnType<typeof createHistoryStatusQueries>;
};
type HistoryPolicy = {
  priority: number;
  /** A job's message budget, the token budget's stand-in (`planHistoryJobs`). */
  jobMaxMessages: number;
  /** The share of the queue starts leave to live and control work (`LIVE_QUEUE_SHARE`). */
  liveQueueShare: number;
  capacityRetryAfterSeconds: number;
};
type Start = { tenantId: string; deviceId: string; chatKey: string };

const StartAction = type({
  "+": "reject",
  params: HistoryParams,
  query: { "+": "reject" },
  body: StartHistoryRun,
});
const StatusAction = type({
  "+": "reject",
  params: HistoryParams,
  query: HistoryStatusQuery,
  body: "undefined",
});
const ControlAction = type({
  "+": "reject",
  params: HistoryRunParams,
  query: { "+": "reject" },
  body: ControlHistoryRun,
});
const invalidRequest: r<InvalidHistoryRequest> = { kind: "invalid_request" };
const startStatus = {
  created: 201,
  existing: 200,
  upload_lock_required: 409,
  not_entitled: 403,
  quota_exhausted: 429,
  history_paused: 409,
  capacity_exhausted: 503,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<StartHistoryRunResult["kind"], ContentfulStatusCode>;
const controlStatus = {
  updated: 200,
  run_ended: 409,
  not_found: 404,
  unauthenticated: 401,
} satisfies Record<ControlHistoryRunResult["kind"], ContentfulStatusCode>;

/** Params, one value per query key and the JSON body (`empty` when there is none), checked once against `schema`. */
async function actionInput<S extends Type>(
  context: Context<ApiEnvironment>,
  schema: S,
  empty: r<Record<string, never>> | undefined,
): Promise<S["infer"] | undefined> {
  const text = await context.req.text();
  let body: unknown = empty;
  try {
    if (text.length !== 0) body = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const input = schema({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors ? undefined : input;
}

/** The run's jobs, prepared for the start batch: one per index range, lock generation and funding filled there. */
function prepareJobs(
  jobs: r<HistoryJobs>,
  scope: r<Start>,
  runId: string,
  run: r<StartHistoryRun>,
  policy: r<HistoryPolicy>,
) {
  return planHistoryJobs(run.windows, {
    maxWindows: MAX_HISTORY_JOB_WINDOWS,
    maxMessages: policy.jobMaxMessages,
  }).map((range) =>
    jobs.prepare({
      kind: "history",
      idempotencyKey: `history:${runId}:${range.fromWindow}`,
      priority: policy.priority,
      payload: {
        tenantId: scope.tenantId,
        chatKey: scope.chatKey,
        historyRunId: runId,
        ...range,
        uploadLockGeneration: 0,
      },
    }),
  );
}

async function start(
  deps: r<{ queries: HistoryQueries; jobs: HistoryJobs; clock: Clock }>,
  scope: r<Start>,
  run: r<StartHistoryRun>,
  policy: r<HistoryPolicy>,
  signal: AbortSignal,
): Promise<WithHistoryRefusals<StartHistoryRunResult>> {
  const runId = uuidv7();
  const prepared = prepareJobs(deps.jobs, scope, runId, run, policy);
  const result = await deps.queries.runs.start(
    {
      ...scope,
      runId,
      planDigest: digest("history_plan.v1", run.windows),
      discovered: run.discovered,
      fetched: run.fetched,
      committed: run.committed ?? 0,
      windows: run.windows,
      jobs: prepared.map((item) => item.job),
      maxQueuedJobs: prepared[0]!.maxQueuedJobs,
      liveQueueReserve: Math.ceil(
        prepared[0]!.maxQueuedJobs * policy.liveQueueShare,
      ),
      now: deps.clock.now(),
    },
    signal,
  );
  if (result.kind === "created")
    for (const item of prepared)
      deps.jobs.notifyEnqueued(item, { kind: "enqueued", jobId: item.job.id });
  return result;
}

function chatRoutes(
  deps: r<{ queries: HistoryQueries; jobs: HistoryJobs; clock: Clock }>,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<HistoryPolicy>,
  budget: r<LlmBudget>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:chatKey/history-runs", async (context) => {
    const input = await actionInput(context, StartAction, undefined);
    if (input === undefined) return context.json(invalidRequest, 400);
    // A run's jobs are paid worker work: once the month's budget is spent no run starts (a started run goes on).
    const refused = await refuseWhenReached(context, budget);
    if (refused !== undefined) return refused;
    const actor = context.get("actor");
    const result: WithHistoryRefusals<StartHistoryRunResult> =
      actor.deviceId === null
        ? { kind: "device_registration_required" }
        : await start(
            deps,
            {
              tenantId: actor.userId,
              deviceId: actor.deviceId,
              chatKey: input.params.chatKey,
            },
            input.body,
            policy,
            context.req.raw.signal,
          );
    logger.info("history.start", {
      requestId: context.get("requestId"),
      state: result.kind,
      ...("jobs" in result ? { count: result.jobs.length } : {}),
    });
    if (result.kind === "quota_exhausted")
      return quotaRefusal(context, result, deps.clock.now());
    if (result.kind === "history_paused")
      return historyPausedRefusal(context, result, deps.clock.now());
    if (result.kind === "capacity_exhausted")
      context.header("retry-after", String(policy.capacityRetryAfterSeconds));
    return context.json(result, startStatus[result.kind]);
  });
  routes.get("/:chatKey/history", async (context) => {
    const input = await actionInput(context, StatusAction, undefined);
    if (input === undefined) return context.json(invalidRequest, 400);
    const page = await deps.queries.status.status({
      tenantId: context.get("actor").userId,
      chatKey: input.params.chatKey,
      limit: HISTORY_STATUS_PAGE_MAX,
      ...(input.query.before === undefined
        ? {}
        : { before: input.query.before }),
    });
    const result: HistoryStatus = { kind: "history", ...page };
    return context.json(result, 200);
  });
  return routes;
}

function runRoutes(
  queries: r<HistoryQueries>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:runId/:action", async (context) => {
    const input = await actionInput(context, ControlAction, {});
    if (input === undefined) return context.json(invalidRequest, 400);
    const result: ControlHistoryRunResult = await queries.runs.control(
      {
        tenantId: context.get("actor").userId,
        runId: input.params.runId,
        action: input.params.action,
        now: clock.now(),
      },
      context.req.raw.signal,
    );
    logger.info("history.control", {
      requestId: context.get("requestId"),
      kind: input.params.action,
      state: "state" in result ? result.state : result.kind,
    });
    return context.json(result, controlStatus[result.kind]);
  });
  return routes;
}

/**
 * History imports (target §4.4): `chats` (mounted at `/v2/chats`) starts a
 * device-planned run and reports a chat's runs; `runs` (`/v2/history-runs`)
 * pauses, resumes and cancels one. Session routes; starting needs the chat's
 * upload lock, like a live window.
 */
export function createHistoryRoutes(
  queries: r<HistoryQueries>,
  jobs: r<HistoryJobs>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<HistoryPolicy>,
  budget: r<LlmBudget>,
) {
  return {
    chats: chatRoutes({ queries, jobs, clock }, logger, policy, budget),
    runs: runRoutes(queries, clock, logger),
  };
}
