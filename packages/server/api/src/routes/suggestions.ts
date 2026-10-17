import type { GeneratedOptions } from "@common/contracts/http/internal/commit";
import {
  SuggestionParams,
  SuggestionQuery,
  type ReadSuggestionResult,
} from "@common/contracts/http/suggestions";
import type { ControlDb } from "@server/common/control-db/client";
import {
  inflightSuggestJob,
  readSuggestion,
  type SuggestionRead,
} from "@server/common/control-db/queries/suggestion-cache";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { digest } from "@server/common/platform/digest";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import type { ActorContext } from "../auth/actor";
import {
  budgetRefusal,
  type BudgetReached,
  type LlmBudget,
} from "../llm-budget";
import { groupInput, groupPage } from "./groups-validation";

type SuggestionPolicy = {
  /** The `generate_suggestion` model and prompt revision this API reads entries for. */
  modelRev: string;
  promptRev: string;
  priority: number;
  capacityRetryAfterSeconds: number;
};
type SuggestJobs = Pick<ReturnType<typeof createJobLifecycle>, "enqueue">;
type Miss = Extract<SuggestionRead, { kind: "miss" }>;
type ReadRequest = {
  groupId: string;
  targetKey: string;
  query: SuggestionQuery;
};

const status = {
  ready: 200,
  pending: 202,
  not_replyable: 200,
  not_processed: 200,
  not_authorized: 403,
  unknown_chat: 409,
  device_registration_required: 409,
  capacity_exhausted: 503,
} satisfies Record<ReadSuggestionResult["kind"], ContentfulStatusCode>;

/**
 * Asks for a `suggest` job for a missing or stale entry, as the caller: its
 * device streams the target from the caller's chat, and the group search
 * authorizes the caller (P3-03). Concurrent misses for the same group,
 * target, epoch and revisions share one job (S10); a caller who cannot
 * stream (no registered device or chat) is pointed at one already running.
 */
async function regenerate(
  control: ControlDb,
  jobs: r<SuggestJobs>,
  policy: r<SuggestionPolicy>,
  actor: r<ActorContext>,
  request: r<ReadRequest>,
  miss: r<Miss>,
  budget: r<LlmBudget>,
  signal: AbortSignal,
): Promise<ReadSuggestionResult | BudgetReached> {
  const key = `suggest:${digest("suggest_job.v1", [
    request.groupId,
    request.targetKey,
    miss.accessEpoch,
    policy.modelRev,
    policy.promptRev,
  ])}`;
  if (actor.deviceId === null || !miss.registered) {
    const running = await inflightSuggestJob(control, key);
    if (running !== null) return { kind: "pending", jobId: running };
    return actor.deviceId === null
      ? { kind: "device_registration_required" }
      : { kind: "unknown_chat" };
  }
  // A job already running is shared above; a new one is paid work, so the month's budget decides.
  const check = await budget.admit();
  if (check.kind === "reached") return check;
  const enqueued = await jobs.enqueue(
    {
      kind: "suggest",
      idempotencyKey: key,
      priority: policy.priority,
      payload: {
        tenantId: actor.userId,
        chatKey: request.query.chatKey,
        groupId: request.groupId,
        targetKey: request.targetKey,
        sourceMessageId: miss.sourceMessageId,
        accessEpoch: miss.accessEpoch,
        requestingDeviceId: actor.deviceId,
      },
    },
    signal,
  );
  return enqueued.kind === "capacity_exhausted"
    ? { kind: "capacity_exhausted" }
    : { kind: "pending", jobId: enqueued.jobId };
}

function ready(read: r<Extract<SuggestionRead, { kind: "ready" }>>) {
  // Both columns hold what a commit validated against the contract and wrote.
  const options = JSON.parse(read.options) as GeneratedOptions["options"];
  const coverage = JSON.parse(read.coverage) as GeneratedOptions["coverage"];
  // The model does not say which memories an option drew on: each carries the suggestion's set.
  const sources = {
    total: read.sources.total,
    memories: read.sources.memories.map(
      (memory: r<(typeof read.sources.memories)[number]>) => ({
        ownerId: memory.ownerId,
        memoryId: memory.memoryId,
      }),
    ),
  };
  return {
    kind: "ready" as const,
    options: options.map((option) => ({ text: option.text, sources })),
    generatedAt: new Date(read.createdAt).toISOString(),
    coverage: {
      owners: coverage.owners,
      ownersSearched: coverage.ownersSearched,
      timedOut: coverage.timedOut,
      truncated: coverage.truncated,
    },
  };
}

/**
 * `GET /v2/groups/{groupId}/suggestions/{targetKey}?chatKey=&sentAt=&sequence=`
 * (target §4.2): one control-DB read authorized by membership and the
 * assignment of the target's chat (C45). A hit answers `ready`; a miss or an
 * entry from an older access epoch answers `pending` with the `suggest` job
 * regenerating it.
 */
export function createSuggestionRoutes(
  control: ControlDb,
  jobs: r<SuggestJobs>,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<SuggestionPolicy>,
  budget: r<LlmBudget>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:groupId/suggestions/:targetKey", async (context) => {
    const started = performance.now();
    const path = groupInput(
      context,
      logger,
      SuggestionParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const query = groupPage(context, logger, SuggestionQuery);
    if (query instanceof Response) return query;
    const actor = context.get("actor");
    const request = { ...path, query };
    const read = await readSuggestion(control, {
      ...path,
      actor: actor.userId,
      chatKey: query.chatKey,
      modelRev: policy.modelRev,
      promptRev: policy.promptRev,
      ...(query.sentAt === undefined
        ? {}
        : { sentAt: Date.parse(query.sentAt) }),
      ...(query.sequence === undefined ? {} : { sequence: query.sequence }),
    });
    const result: ReadSuggestionResult | BudgetReached =
      read.kind === "ready"
        ? ready(read)
        : read.kind === "miss"
          ? await regenerate(
              control,
              jobs,
              policy,
              actor,
              request,
              read,
              budget,
              context.req.raw.signal,
            )
          : { kind: read.kind };
    if (result.kind === "capacity_exhausted")
      context.header("retry-after", String(policy.capacityRetryAfterSeconds));
    logger.info("suggestion.read", {
      requestId: context.get("requestId"),
      groupId: path.groupId,
      kind: result.kind,
      durationMs: Math.round(performance.now() - started),
      ...(result.kind === "pending" ? { jobId: result.jobId } : {}),
    });
    if (result.kind === "reached") return budgetRefusal(context, result);
    return context.json(result, status[result.kind]);
  });
  return routes;
}
