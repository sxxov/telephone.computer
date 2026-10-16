import type { InvalidMemoriesRequest } from "@common/contracts/http/memories";
import {
  MemoryByIdParams,
  MemoryByIdQuery,
  type MemoryByIdResult,
} from "@common/contracts/http/memory-search";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import { createMemoryActionQueries } from "@server/common/control-db/queries/memory-actions";
import { createMemoryPlaceQueries } from "@server/common/control-db/queries/memory-places";
import { memoryAcross } from "@server/common/memory/across";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import type { TenantPool } from "../commit/tenant";
import { MEMORY_ACROSS_DEADLINE_MS, MEMORY_ACROSS_POLICY } from "../limits";
import { queryOf } from "./memories";
import { memoryViews, requestRead } from "./memory-view";

const status = {
  memory: 200,
  not_found: 404,
  tenant_unavailable: 503,
  unauthenticated: 401,
} satisfies Record<MemoryByIdResult["kind"], ContentfulStatusCode>;

type Deps = {
  access: Pick<ReturnType<typeof createMemoryAccessQueries>, "ownTenantReady">;
  shared: Pick<ReturnType<typeof createMemoryActionQueries>, "sharedMembers">;
  places: ReturnType<typeof createMemoryPlaceQueries>;
  tenants: Pick<TenantPool, "read">;
  logger: r<ReturnType<typeof createLogger>>;
};

async function readOne(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
): Promise<MemoryByIdResult | r<InvalidMemoriesRequest>> {
  const params = MemoryByIdParams(context.req.param());
  const query = queryOf(context, MemoryByIdQuery);
  if (params instanceof ArkErrors || query === undefined)
    return { kind: "invalid_request" };
  const actor = context.get("actor").userId;
  const signal = context.req.raw.signal;
  const found = await memoryAcross(
    {
      access: {
        sharedMembers: (reader, chatKey, limit, owner) =>
          deps.shared.sharedMembers(reader, chatKey, limit, owner),
      },
      read: requestRead(deps.tenants, deps.logger, context.get("requestId")),
      logger: deps.logger,
      policy: MEMORY_ACROSS_POLICY,
    },
    {
      actor,
      ownReady: await deps.access.ownTenantReady(actor),
      memoryId: params.memoryId,
      owner: query.owner ?? null,
      signal,
      deadline: AbortSignal.any([
        signal,
        AbortSignal.timeout(MEMORY_ACROSS_DEADLINE_MS),
      ]),
    },
  );
  if (found.kind !== "memory") return found;
  const [memory] = await memoryViews(deps.places, actor, [found.memory]);
  return { kind: "memory", memory: memory! };
}

/**
 * `GET /v2/memories/{memoryId}?owner=` (P3-20): one memory with its history
 * and citations, in any state, authorized like the reads that found it: the
 * caller's own, or a member's through a chat they assigned to an active Space
 * both belong to. The citations name source messages by id and time only.
 * Mounted after the other single-segment routes, so `/remember` and
 * `/search` are theirs.
 */
export function createMemoryByIdRoutes(
  control: ControlDb,
  tenants: Pick<TenantPool, "read">,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{ requiredSchemaVersion: number }>,
) {
  const deps: Deps = {
    access: createMemoryAccessQueries(control, policy),
    shared: createMemoryActionQueries(control, policy),
    places: createMemoryPlaceQueries(control),
    tenants,
    logger,
  };
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:memoryId", async (context) => {
    const started = performance.now();
    const result = await readOne(deps, context);
    logger.info("memory.read", {
      requestId: context.get("requestId"),
      kind: result.kind,
      durationMs: Math.round(performance.now() - started),
    });
    return result.kind === "invalid_request"
      ? context.json(result, 400)
      : context.json(result, status[result.kind]);
  });
  return routes;
}
