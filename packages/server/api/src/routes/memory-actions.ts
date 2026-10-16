import {
  ClearChatMemoriesRequest,
  ClearMemoriesStatusParams,
  DeleteMemoryParams,
  MemoriesBySourcesRequest,
  type ClearChatMemoriesResult,
  type ClearMemoriesStatusResult,
  type DeleteMemoryResult,
  type MemoriesBySourcesResult,
} from "@common/contracts/http/memory-actions";
import type { InvalidMemoriesRequest } from "@common/contracts/http/memories";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import { createMemoryActionQueries } from "@server/common/control-db/queries/memory-actions";
import { createMemoryPlaceQueries } from "@server/common/control-db/queries/memory-places";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import {
  memoriesForSources,
  type BySourcesPolicy,
} from "@server/common/memory/by-sources";
import type { Clock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { deleteMemory } from "../commit/memory-delete";
import { onTenant, type SchemaWait, type TenantPool } from "../commit/tenant";
import { memoryBriefs, type MemoryPlaces } from "./memory-view";

/** What the memory actions need beside the control DB and the tenant pool. */
export type MemoryActionPolicy = {
  /** The tenant schema its writes need, and the answer's retry hint. */
  requiredSchemaVersion: number;
  retryAfterSeconds: number;
  applyOutboxPriority: number;
  clearPriority: number;
  sources: BySourcesPolicy & { deadlineMs: number };
  /** A write to a tenant behind the write schema queues its migration (P3-09). */
  schemaWait: SchemaWait;
};
type ActionJobs = Pick<
  ReturnType<typeof createJobLifecycle>,
  "enqueue" | "prepare"
>;
type Deps = {
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "ownTenantReady">;
  actions: ReturnType<typeof createMemoryActionQueries>;
  places: MemoryPlaces;
  tenants: TenantPool;
  jobs: ActionJobs;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
  policy: r<MemoryActionPolicy>;
};

const invalidRequest: r<InvalidMemoriesRequest> = { kind: "invalid_request" };
const sourcesStatus = {
  sources: 200,
  tenant_unavailable: 503,
  unauthenticated: 401,
} satisfies Record<MemoriesBySourcesResult["kind"], ContentfulStatusCode>;
const deleteStatus = {
  deleted: 200,
  not_found: 404,
  tenant_unavailable: 503,
  unauthenticated: 401,
} satisfies Record<DeleteMemoryResult["kind"], ContentfulStatusCode>;
const clearStatus = {
  started: 202,
  existing: 200,
  not_found: 404,
  capacity_exhausted: 503,
  tenant_unavailable: 503,
  unauthenticated: 401,
} satisfies Record<ClearChatMemoriesResult["kind"], ContentfulStatusCode>;
const progressStatus = {
  status: 200,
  not_found: 404,
  unauthenticated: 401,
} satisfies Record<ClearMemoriesStatusResult["kind"], ContentfulStatusCode>;

/** The request's JSON body, checked against `schema`; undefined when it is not valid JSON or does not fit. */
async function bodyOf<S extends Type>(
  context: Context<ApiEnvironment>,
  schema: S,
): Promise<S["infer"] | undefined> {
  if (Object.keys(context.req.queries()).length > 0) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const checked = schema(body);
  return checked instanceof ArkErrors ? undefined : checked;
}

/** The request's path parameters, checked against `schema`, and no query. */
function paramsOf<S extends Type>(
  context: Context<ApiEnvironment>,
  schema: S,
): S["infer"] | undefined {
  if (Object.keys(context.req.queries()).length > 0) return undefined;
  const checked = schema(context.req.param());
  return checked instanceof ArkErrors ? undefined : checked;
}

async function readSources(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
): Promise<MemoriesBySourcesResult | r<InvalidMemoriesRequest>> {
  const request = await bodyOf(context, MemoriesBySourcesRequest);
  if (request === undefined) return invalidRequest;
  const actor = context.get("actor").userId;
  const requestId = context.get("requestId");
  const { policy } = deps;
  const signal = context.req.raw.signal;
  const found = await memoriesForSources(
    {
      access: deps.actions,
      read: (tenantId, readSignal, work) =>
        onTenant(
          () => deps.tenants.read(tenantId, readSignal, work),
          deps.logger,
          { requestId, tenantId },
        ),
      logger: deps.logger,
      policy: policy.sources,
    },
    {
      actor,
      ownReady: await deps.access.ownTenantReady(actor),
      chatKey: request.chatKey,
      sourceMessageIds: request.sourceMessageIds,
      signal,
      deadline: AbortSignal.any([
        signal,
        AbortSignal.timeout(policy.sources.deadlineMs),
      ]),
    },
  );
  if (found.kind !== "sources") return found;
  // The popover's memories come with their owner and Space, found for the page's chats at once.
  const briefs = await memoryBriefs(
    deps.places,
    actor,
    found.items.map((item) => item.memories),
  );
  return {
    kind: "sources",
    items: found.items.map((item, index) => ({
      sourceMessageId: item.sourceMessageId,
      count: item.count,
      memories: briefs[index]!,
    })),
    coverage: found.coverage,
  };
}

async function removeMemory(
  deps: r<Deps>,
  control: ControlDb,
  context: Context<ApiEnvironment>,
): Promise<DeleteMemoryResult | r<InvalidMemoriesRequest>> {
  const params = paramsOf(context, DeleteMemoryParams);
  if (params === undefined) return invalidRequest;
  const answer = await deleteMemory(
    {
      pool: deps.tenants,
      jobs: deps.jobs,
      clock: deps.clock,
      logger: deps.logger,
      applyOutboxPriority: deps.policy.applyOutboxPriority,
      schemaWait: deps.policy.schemaWait,
    },
    control,
    {
      tenantId: context.get("actor").userId,
      memoryId: params.memoryId,
      requestId: context.get("requestId"),
    },
    context.req.raw.signal,
  );
  return { kind: answer };
}

/** One clear job for the chat: the one running, or a new one under its own key (a finished clear never blocks the next). */
async function startClear(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
): Promise<ClearChatMemoriesResult | r<InvalidMemoriesRequest>> {
  const request = await bodyOf(context, ClearChatMemoriesRequest);
  if (request === undefined) return invalidRequest;
  const tenantId = context.get("actor").userId;
  const { chatKey } = request;
  const { policy } = deps;
  if (!(await deps.actions.ownsChat(tenantId, chatKey)))
    return { kind: "not_found" };
  // Before its first memory the user has no memory database, and nothing to clear.
  if (!(await deps.access.ownTenantReady(tenantId)))
    return { kind: "tenant_unavailable" };
  const running = await deps.actions.runningClear(tenantId, chatKey);
  if (running !== null) return { kind: "existing", jobId: running };
  const queued = await deps.jobs.enqueue(
    {
      kind: "clear_chat_memories",
      idempotencyKey: `clear_chat_memories:${digest("clear_chat_memories_job.v1", [tenantId, chatKey, uuidv7()])}`,
      priority: policy.clearPriority,
      payload: { tenantId, chatKey },
    },
    context.req.raw.signal,
  );
  if (queued.kind === "capacity_exhausted")
    return { kind: "capacity_exhausted" };
  return {
    kind: queued.kind === "enqueued" ? "started" : "existing",
    jobId: queued.jobId,
  };
}

async function readProgress(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
): Promise<ClearMemoriesStatusResult | r<InvalidMemoriesRequest>> {
  const params = paramsOf(context, ClearMemoriesStatusParams);
  if (params === undefined) return invalidRequest;
  const progress = await deps.actions.clearStatus(
    context.get("actor").userId,
    params.jobId,
  );
  return progress === null
    ? { kind: "not_found" }
    : { kind: "status", ...progress };
}

/**
 * The memory actions of the final UI (P3-17), mounted at `/v2/memories`:
 * - `POST /by-sources` names messages of the caller's chat and answers the
 *   count and first memories (with text) citing each, the caller's own and
 *   those shared through a workspace both belong to.
 * - `DELETE /{memoryId}` invalidates one of the caller's own memories as
 *   `user_deleted`; the suggestions citing it go with it.
 * - `POST /clear` starts the control job that invalidates a chat's active
 *   memories in bounded batches, and `GET /clear/{jobId}` reports its progress.
 *
 * Every action opens the caller's own tenant, except the shared half of
 * by-sources, which reads only what the group's search could read, so only a
 * memory's owner can delete or clear it. By-sources carries the first
 * memories' text, owner and Space, as the message popover shows them
 * (P3-20); no answer carries a message's own text.
 */
export function createMemoryActionRoutes(
  control: ControlDb,
  tenants: TenantPool,
  jobs: ActionJobs,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<MemoryActionPolicy>,
) {
  const deps: r<Deps> = {
    access: createMemoryAccessQueries(control, policy),
    actions: createMemoryActionQueries(control, policy),
    places: createMemoryPlaceQueries(control),
    tenants,
    jobs,
    clock,
    logger,
    policy,
  };
  const routes = new Hono<ApiEnvironment>();
  /** Runs one action, logs it at the boundary and answers with the status of its kind. */
  async function respond<R extends { kind: string }>(
    context: Context<ApiEnvironment>,
    event: string,
    run: () => Promise<R | r<InvalidMemoriesRequest>>,
    statuses: Readonly<Record<R["kind"], ContentfulStatusCode>>,
  ) {
    const started = performance.now();
    const result = await run();
    logger.info(event, {
      requestId: context.get("requestId"),
      kind: result.kind,
      durationMs: Math.round(performance.now() - started),
    });
    if (result.kind === "invalid_request")
      return context.json(invalidRequest, 400);
    if (
      result.kind === "tenant_unavailable" ||
      result.kind === "capacity_exhausted"
    )
      context.header("retry-after", String(policy.retryAfterSeconds));
    return context.json(result, statuses[result.kind as R["kind"]]);
  }
  routes.post("/by-sources", (context) =>
    respond(
      context,
      "memory.sources_read",
      () => readSources(deps, context),
      sourcesStatus,
    ),
  );
  routes.delete("/:memoryId", (context) =>
    respond(
      context,
      "memory.delete_request",
      () => removeMemory(deps, control, context),
      deleteStatus,
    ),
  );
  routes.post("/clear", (context) =>
    respond(
      context,
      "memory.clear_request",
      () => startClear(deps, context),
      clearStatus,
    ),
  );
  routes.get("/clear/:jobId", (context) =>
    respond(
      context,
      "memory.clear_status",
      () => readProgress(deps, context),
      progressStatus,
    ),
  );
  return routes;
}
