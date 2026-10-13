import {
  OwnerMemoriesPage,
  type GroupMemoriesResult,
  type InvalidMemoriesRequest,
  type OwnerMemoriesResult,
} from "@common/contracts/http/memories";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import {
  memoryPage,
  type BrowsedMemory,
  type MemoryPosition,
} from "@server/common/memory/browse";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { onTenant, type TenantPool } from "../commit/tenant";

type SharedMemory = Extract<
  GroupMemoriesResult,
  { kind: "memories" }
>["items"][number];
type OwnerMemory = Extract<
  OwnerMemoriesResult,
  { kind: "memories" }
>["items"][number];

const invalidRequest: r<InvalidMemoriesRequest> = { kind: "invalid_request" };
const status = {
  memories: 200,
  tenant_unavailable: 503,
  unauthenticated: 401,
} satisfies Record<OwnerMemoriesResult["kind"], ContentfulStatusCode>;

/** A memory's place in the order as a cursor: `${sourceStartAt}.${recordedAt}.${id}`. */
export function positionCursor(position: r<MemoryPosition>): string {
  return `${position.sourceStartAt}.${position.recordedAt}.${position.id}`;
}

/** A memory as any reader of it may see it: its text, times and history. */
export function sharedMemory(memory: r<BrowsedMemory>): SharedMemory {
  return {
    id: memory.id,
    text: memory.content,
    sourceStartAt: memory.sourceStartAt,
    sourceEndAt: memory.sourceEndAt,
    recordedAt: memory.recordedAt,
    status: memory.status,
    supersededBy: [...memory.supersededBy],
    reasons: [...memory.reasons],
    citations: memory.citations.map((citation) => ({
      sourceMessageId: citation.sourceMessageId,
      sentAt: citation.sentAt,
    })),
  };
}

/** The owner's own memory: also its speaker and subject refs, and its citations' revisions. */
function ownerMemory(memory: r<BrowsedMemory>): OwnerMemory {
  return {
    ...sharedMemory(memory),
    speakerRef: memory.speakerRef,
    subjectRef: memory.subjectRef,
    citations: memory.citations.map((citation) => ({ ...citation })),
  };
}

/** The request's query parameters, each given once, checked against `schema`. */
export function queryOf<S extends Type>(
  context: Context<ApiEnvironment>,
  schema: S,
): S["infer"] | undefined {
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const query = schema(
    Object.fromEntries(entries.map(([key, values]) => [key, values[0]!])),
  );
  return query instanceof ArkErrors ? undefined : query;
}

type OwnerDeps = {
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "ownTenantReady">;
  tenants: Pick<TenantPool, "read">;
  logger: r<ReturnType<typeof createLogger>>;
};

async function ownerMemories(
  deps: r<OwnerDeps>,
  context: Context<ApiEnvironment>,
  page: r<OwnerMemoriesPage>,
): Promise<OwnerMemoriesResult> {
  const tenantId = context.get("actor").userId;
  // Before the user's memory database is ready it holds no memories.
  if (!(await deps.access.ownTenantReady(tenantId)))
    return { kind: "memories", items: [], next: null };
  const { cursor } = page;
  const found = await onTenant(
    () =>
      deps.tenants.read(tenantId, context.req.raw.signal, (db) =>
        memoryPage(db, {
          chatKeys: [page.chatKey],
          ...(cursor === undefined ? {} : { after: cursor }),
          limit: page.limit,
        }),
      ),
    deps.logger,
    { requestId: context.get("requestId"), tenantId },
  );
  if (found.kind !== "ready") return found;
  const { items, next } = found.value;
  return {
    kind: "memories",
    items: items.map(ownerMemory),
    next: next === null ? null : positionCursor(next),
  };
}

/**
 * `GET /v2/memories?chatKey=&cursor=&limit=`: one page of the caller's
 * memories of one of their chats, newest first, each with its status,
 * replacements and invalidation reasons (C31, C33), read from their own
 * tenant DB. The browsing screens are M2e's.
 */
export function createMemoriesRoutes(
  control: ControlDb,
  tenants: Pick<TenantPool, "read">,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{ requiredSchemaVersion: number }>,
) {
  const deps: OwnerDeps = {
    access: createMemoryAccessQueries(control, policy),
    tenants,
    logger,
  };
  const routes = new Hono<ApiEnvironment>();
  routes.get("/", async (context) => {
    const started = performance.now();
    const page = queryOf(context, OwnerMemoriesPage);
    const result =
      page === undefined
        ? invalidRequest
        : await ownerMemories(deps, context, page);
    deps.logger.info("memory.browsed", {
      requestId: context.get("requestId"),
      kind: result.kind,
      ...(result.kind === "memories" ? { count: result.items.length } : {}),
      durationMs: Math.round(performance.now() - started),
    });
    return result.kind === "invalid_request"
      ? context.json(result, 400)
      : context.json(result, status[result.kind]);
  });
  return routes;
}
