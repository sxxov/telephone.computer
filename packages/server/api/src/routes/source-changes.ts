import {
  RequestSourceChange,
  SourceChangeParams,
  type InvalidSourceChange,
  type RequestSourceChangeResult,
} from "@common/contracts/http/source-changes";
import type { ControlDb } from "@server/common/control-db/client";
import type { createSourceChangeQueries } from "@server/common/control-db/queries/source-changes";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import {
  reportEdit,
  type EditReportDeps,
} from "../commit/source-edit-invalidate";
import {
  budgetRefusal,
  type BudgetReached,
  type LlmBudget,
} from "../llm-budget";
import { quotaRefusal, type WithQuotaRefused } from "../quota";

type SourceChangePolicy = {
  /** An edit's priority among `source_change` jobs; worker kinds order first (target §4.4). */
  editPriority: number;
  /** A delete's priority among control jobs. */
  deletePriority: number;
  capacityRetryAfterSeconds: number;
};
type SourceChangeJobs = Pick<
  ReturnType<typeof createJobLifecycle>,
  "prepare" | "notifyEnqueued"
>;
type Queries = ReturnType<typeof createSourceChangeQueries>;
type Change = {
  tenantId: string;
  deviceId: string;
  chatKey: string;
  change: RequestSourceChange;
  now: number;
};

const SourceChangeAction = type({
  "+": "reject",
  params: SourceChangeParams,
  query: { "+": "reject" },
  body: RequestSourceChange,
});
const invalidRequest: r<InvalidSourceChange> = { kind: "invalid_request" };
const status = {
  enqueued: 201,
  existing: 200,
  recorded: 202,
  rejected: 409,
  upload_lock_required: 409,
  quota_exhausted: 429,
  capacity_exhausted: 503,
  tenant_unavailable: 503,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<RequestSourceChangeResult["kind"], ContentfulStatusCode>;

async function changeInput(context: Context<ApiEnvironment>) {
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const input = SourceChangeAction({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors ? undefined : input;
}

/** The job for a change: an edit re-extracts its window on a worker, a delete runs in the API. */
function prepare(
  jobs: r<SourceChangeJobs>,
  policy: r<SourceChangePolicy>,
  input: r<Change>,
) {
  const { change, tenantId, chatKey } = input;
  // One job per (tenant, chat, message, kind, revision, order, digest); the key stays a bounded token.
  const key = digest("source_change_job.v1", [
    tenantId,
    chatKey,
    change.sourceMessageId,
    change.kind,
    change.revision,
    change.revisionOrder ?? null,
    change.digest,
  ]);
  if (change.kind === "edit")
    return jobs.prepare({
      kind: "source_change",
      idempotencyKey: `source_change:${key}`,
      priority: policy.editPriority,
      // The enqueue batch sets the lock generation the device holds and the funding group.
      payload: {
        tenantId,
        chatKey,
        sourceMessageId: change.sourceMessageId,
        revision: change.revision,
        revisionOrder: change.revisionOrder!,
        ...change.window!,
        digest: change.digest,
        uploadLockGeneration: 0,
      },
    });
  return jobs.prepare({
    kind: "source_delete",
    idempotencyKey: `source_delete:${key}`,
    priority: policy.deletePriority,
    payload: {
      tenantId,
      chatKey,
      sourceMessageId: change.sourceMessageId,
      change: change.kind,
      revision: change.revision,
      digest: change.digest,
    },
  });
}

/** Enqueues the change; the job library logs and wakes the control runner or the machine manager. */
async function enqueue(
  queries: Queries,
  jobs: r<SourceChangeJobs>,
  policy: r<SourceChangePolicy>,
  input: r<Change>,
  signal: AbortSignal,
) {
  const prepared = prepare(jobs, policy, input);
  const result = await queries.enqueue(
    {
      prepared,
      deviceId: input.deviceId,
      // An edit's window is what its worker re-extracts; a delete has none and costs nothing.
      messages: input.change.window?.messageCount ?? 0,
      now: input.now,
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
 * An edit reports at once (P2-13): its invalidations apply before the
 * answer, and its `source_change` job, when funded, regenerates. A delete
 * is a `source_delete` control job.
 */
async function applyChange(
  queries: Queries,
  jobs: r<SourceChangeJobs>,
  policy: r<SourceChangePolicy>,
  edits: r<EditReportDeps>,
  control: ControlDb,
  budget: r<LlmBudget>,
  input: r<Change>,
  signal: AbortSignal,
): Promise<WithQuotaRefused<RequestSourceChangeResult> | BudgetReached> {
  const { change } = input;
  const queue = () => enqueue(queries, jobs, policy, input, signal);
  if (change.kind === "edit")
    return reportEdit(
      edits,
      control,
      {
        tenantId: input.tenantId,
        edit: {
          chatKey: input.chatKey,
          sourceMessageId: change.sourceMessageId,
          revision: change.revision,
          revisionOrder: change.revisionOrder!,
          digest: change.digest,
        },
      },
      async () => {
        // The edit's re-extraction is a paid worker job, so the month's budget decides; its invalidations are
        // free and apply either way.
        const check = await budget.admit();
        return check.kind === "reached" ? check : queue();
      },
      signal,
    );
  const result = await queue();
  // A delete needs no funding, so only an edit can be unfunded.
  if (result.kind === "unfunded")
    throw new TypeError("A delete is never unfunded");
  return result;
}

/**
 * `POST /v2/chats/{chatKey}/source-changes`: the device holding the chat's
 * upload lock reports an edit (its invalidations at once, then a
 * `source_change` worker job when funded) or a delete (a `source_delete`
 * control job) of one message, content-free (target §4.3).
 */
export function createSourceChangeRoutes(
  queries: Queries,
  jobs: r<SourceChangeJobs>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<SourceChangePolicy>,
  edits: r<EditReportDeps>,
  control: ControlDb,
  budget: r<LlmBudget>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:chatKey/source-changes", async (context) => {
    const input = await changeInput(context);
    if (input === undefined) return context.json(invalidRequest, 400);
    const actor = context.get("actor");
    const result: WithQuotaRefused<RequestSourceChangeResult> | BudgetReached =
      actor.deviceId === null
        ? { kind: "device_registration_required" }
        : await applyChange(
            queries,
            jobs,
            policy,
            edits,
            control,
            budget,
            {
              tenantId: actor.userId,
              deviceId: actor.deviceId,
              chatKey: input.params.chatKey,
              change: input.body,
              now: clock.now(),
            },
            context.req.raw.signal,
          );
    logger.info("source.change_enqueue", {
      requestId: context.get("requestId"),
      kind: input.body.kind,
      state: result.kind,
      ...("jobId" in result ? { jobId: result.jobId } : {}),
      ...("code" in result ? { code: result.code } : {}),
    });
    if (result.kind === "reached") return budgetRefusal(context, result);
    if (result.kind === "quota_exhausted")
      return quotaRefusal(context, result, clock.now());
    if (
      result.kind === "capacity_exhausted" ||
      result.kind === "tenant_unavailable"
    )
      context.header("retry-after", String(policy.capacityRetryAfterSeconds));
    return context.json(result, status[result.kind]);
  });
  return routes;
}
