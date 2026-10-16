import {
  RememberMessageRequest,
  RememberRequestParams,
  type OpenRememberRequestsResult,
  type RememberMessageResult,
  type RememberRequestResult,
} from "@common/contracts/http/memory-remember";
import { MAX_OPEN_REMEMBER_REQUESTS } from "@common/contracts/limits";
import type { InvalidMemoriesRequest } from "@common/contracts/http/memories";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import { createRememberQueries } from "@server/common/control-db/queries/remember-requests";
import { memoriesBySources } from "@server/common/tenant-db/queries/memory-sources";
import type { Clock } from "@server/common/platform/clock";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { onTenant, type TenantPool } from "../commit/tenant";

/** What the remember routes need of the API's policy. */
export type RememberPolicy = {
  /** How long a request stays open before it reads as failed. */
  ttlMs: number;
  /** The `Retry-After` of `too_many_open`. */
  retryAfterSeconds: number;
  /** The tenant schema its memory database must be at to be read. */
  requiredSchemaVersion: number;
};

const invalidRequest: r<InvalidMemoriesRequest> = { kind: "invalid_request" };
const requestStatus = {
  requested: 201,
  existing: 200,
  already_remembered: 200,
  not_found: 404,
  too_many_open: 429,
  unauthenticated: 401,
} satisfies Record<RememberMessageResult["kind"], ContentfulStatusCode>;
const readStatus = {
  request: 200,
  not_found: 404,
  unauthenticated: 401,
} satisfies Record<RememberRequestResult["kind"], ContentfulStatusCode>;
const openStatus = {
  requests: 200,
  unauthenticated: 401,
} satisfies Record<OpenRememberRequestsResult["kind"], ContentfulStatusCode>;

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

type Deps = {
  requests: ReturnType<typeof createRememberQueries>;
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "ownTenantReady">;
  tenants: Pick<TenantPool, "read">;
  clock: Clock;
  logger: r<ReturnType<typeof createLogger>>;
  policy: r<RememberPolicy>;
};

function expiryOf(deps: r<Deps>) {
  return { expiresBefore: deps.clock.now() - deps.policy.ttlMs };
}

function logged(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
  event: string,
  fields: r<{ kind: string; count?: number }>,
) {
  deps.logger.info(event, { requestId: context.get("requestId"), ...fields });
}

/**
 * The first valid memory of the caller's own that cites the message, or null
 * when there is none or their memory database cannot be read just now (the
 * request is then made, as it was before this check existed).
 */
async function validMemoryOf(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
  request: r<RememberMessageRequest>,
): Promise<string | null> {
  const tenantId = context.get("actor").userId;
  if (!(await deps.access.ownTenantReady(tenantId))) return null;
  const found = await onTenant(
    () =>
      deps.tenants.read(tenantId, context.req.raw.signal, (db) =>
        memoriesBySources(db, {
          chatKeys: [request.chatKey],
          sourceMessageIds: [request.sourceMessageId],
          memoriesPerSource: 1,
        }),
      ),
    deps.logger,
    { requestId: context.get("requestId"), tenantId },
  );
  if (found.kind !== "ready") return null;
  return found.value.get(request.sourceMessageId)?.memories[0]?.id ?? null;
}

async function ask(deps: r<Deps>, context: Context<ApiEnvironment>) {
  const request = await bodyOf(context, RememberMessageRequest);
  if (request === undefined) return context.json(invalidRequest, 400);
  const userId = context.get("actor").userId;
  const owned = await deps.requests.ownsChat(userId, request.chatKey);
  // A message that already has a valid memory of the caller's gets no second one (P3-20).
  const memoryId = owned ? await validMemoryOf(deps, context, request) : null;
  const created =
    !owned || memoryId !== null
      ? undefined
      : await deps.requests.create(
          {
            id: uuidv7(),
            userId,
            chatKey: request.chatKey,
            sourceMessageId: request.sourceMessageId,
            now: deps.clock.now(),
            ...expiryOf(deps),
            maxOpen: MAX_OPEN_REMEMBER_REQUESTS,
          },
          context.req.raw.signal,
        );
  const result: RememberMessageResult =
    memoryId !== null
      ? { kind: "already_remembered", memoryId }
      : created === undefined
        ? { kind: "not_found" }
        : created.kind === "requested"
          ? { kind: "requested", requestId: created.id, status: "pending" }
          : created.kind === "existing"
            ? {
                kind: "existing",
                requestId: created.id,
                status: created.status,
              }
            : { kind: "too_many_open" };
  logged(deps, context, "memory.remember_request", { kind: result.kind });
  if (result.kind === "too_many_open")
    context.header("retry-after", String(deps.policy.retryAfterSeconds));
  return context.json(result, requestStatus[result.kind]);
}

async function readOne(deps: r<Deps>, context: Context<ApiEnvironment>) {
  if (Object.keys(context.req.queries()).length > 0)
    return context.json(invalidRequest, 400);
  const params = RememberRequestParams(context.req.param());
  if (params instanceof ArkErrors) return context.json(invalidRequest, 400);
  const row = await deps.requests.read(
    context.get("actor").userId,
    params.requestId,
    expiryOf(deps),
  );
  const result: RememberRequestResult =
    row === null
      ? { kind: "not_found" }
      : {
          kind: "request",
          requestId: row.id,
          chatKey: row.chatKey,
          sourceMessageId: row.sourceMessageId,
          status: row.status,
          ...(row.memoryId === null ? {} : { memoryId: row.memoryId }),
        };
  logged(deps, context, "memory.remember_read", { kind: result.kind });
  return context.json(result, readStatus[result.kind]);
}

async function listOpen(deps: r<Deps>, context: Context<ApiEnvironment>) {
  if (Object.keys(context.req.queries()).length > 0)
    return context.json(invalidRequest, 400);
  const rows = await deps.requests.pending(
    context.get("actor").userId,
    expiryOf(deps),
    MAX_OPEN_REMEMBER_REQUESTS,
  );
  const result: OpenRememberRequestsResult = {
    kind: "requests",
    items: rows.map((row) => ({
      requestId: row.id,
      chatKey: row.chatKey,
      sourceMessageId: row.sourceMessageId,
    })),
  };
  logged(deps, context, "memory.remember_open", {
    kind: result.kind,
    count: rows.length,
  });
  return context.json(result, openStatus[result.kind]);
}

/**
 * Remember this (P3-18, C127), mounted at `/v2/memories`:
 * - `POST /remember` records a request to remember one message of the
 *   caller's chat: a content-free row, the caller's only. The device's sync
 *   service then uploads that message's window with a remember hint. A
 *   message that already has a valid memory of the caller's answers
 *   `already_remembered` with it instead (P3-20).
 * - `GET /remember/{requestId}` reads one of the caller's requests: its
 *   status and, once done, the memory id the app shows under the message.
 * - `GET /remember` lists the caller's requests that wait for a window, for
 *   the sync service.
 * No answer carries message or memory text.
 */
export function createRememberRoutes(
  control: ControlDb,
  tenants: Pick<TenantPool, "read">,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<RememberPolicy>,
) {
  const deps: r<Deps> = {
    requests: createRememberQueries(control),
    access: createMemoryAccessQueries(control, policy),
    tenants,
    clock,
    logger,
    policy,
  };
  const routes = new Hono<ApiEnvironment>();
  routes.post("/remember", (context) => ask(deps, context));
  routes.get("/remember/:requestId", (context) => readOne(deps, context));
  routes.get("/remember", (context) => listOpen(deps, context));
  return routes;
}
