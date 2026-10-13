import { GroupParams } from "@common/contracts/http/groups";
import {
  GroupMemoriesPage,
  GroupMemoriesParams,
  SharedAssignmentsPage,
  type GroupMemoriesResult,
  type InvalidMemoriesRequest,
  type SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import type { ControlDb } from "@server/common/control-db/client";
import { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { createMemoryAccessQueries } from "@server/common/control-db/queries/memory-access";
import {
  browseGroupMemories,
  type GroupBrowseContext,
} from "@server/common/memory/browse-group";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { onTenant, type TenantPool } from "../commit/tenant";
import { positionCursor, queryOf, sharedMemory } from "./memories";

const invalidRequest: r<InvalidMemoriesRequest> = { kind: "invalid_request" };
const listStatus = {
  assignments: 200,
  not_authorized: 403,
  access_changed: 409,
  unauthenticated: 401,
} satisfies Record<SharedAssignmentsResult["kind"], ContentfulStatusCode>;
const browseStatus = {
  memories: 200,
  not_authorized: 403,
  not_found: 404,
  access_changed: 409,
  tenant_unavailable: 503,
  unauthenticated: 401,
} satisfies Record<GroupMemoriesResult["kind"], ContentfulStatusCode>;

type Deps = {
  access: ReturnType<typeof createMemoryAccessQueries>;
  browse: Omit<GroupBrowseContext, "read">;
  tenants: Pick<TenantPool, "read">;
  logger: r<ReturnType<typeof createLogger>>;
};

async function listAssignments(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
): Promise<SharedAssignmentsResult | r<InvalidMemoriesRequest>> {
  const path = GroupParams(context.req.param());
  const page = queryOf(context, SharedAssignmentsPage);
  if (path instanceof ArkErrors || page === undefined) return invalidRequest;
  return deps.access.sharedAssignments(
    path.groupId,
    context.get("actor").userId,
    page,
  );
}

async function browseAssignment(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
): Promise<GroupMemoriesResult | r<InvalidMemoriesRequest>> {
  const path = GroupMemoriesParams(context.req.param());
  const page = queryOf(context, GroupMemoriesPage);
  if (path instanceof ArkErrors || page === undefined) return invalidRequest;
  const requestId = context.get("requestId");
  const result = await browseGroupMemories(
    {
      ...deps.browse,
      read: (tenantId, signal, work) =>
        onTenant(() => deps.tenants.read(tenantId, signal, work), deps.logger, {
          requestId,
          tenantId,
        }),
    },
    {
      groupId: path.groupId,
      actor: context.get("actor").userId,
      assignmentId: path.assignmentId,
      ...(page.cursor === undefined ? {} : { after: page.cursor }),
      limit: page.limit,
      signal: context.req.raw.signal,
    },
  );
  if (result.kind !== "memories") return { kind: result.kind };
  return {
    kind: "memories",
    accessEpoch: result.accessEpoch,
    items: result.items.map(sharedMemory),
    next:
      result.next === null
        ? null
        : `${result.accessEpoch}.${positionCursor(result.next)}`,
  };
}

function respond(
  deps: r<Deps>,
  context: Context<ApiEnvironment>,
  result: r<{ kind: string; items?: readonly unknown[] }>,
  status: ContentfulStatusCode,
  started: number,
) {
  deps.logger.info("memory.group_browsed", {
    requestId: context.get("requestId"),
    kind: result.kind,
    ...(result.items === undefined ? {} : { count: result.items.length }),
    durationMs: Math.round(performance.now() - started),
  });
  return context.json(result, status);
}

/**
 * Shared memory browsing (C17), mounted at `/v2/groups`:
 * - `GET /{groupId}/assignments?cursor=` lists the assignments a member may
 *   browse, newest first, without naming any chat.
 * - `GET /{groupId}/assignments/{assignmentId}/memories?cursor=` returns
 *   one page of that assignment's memories, newest first, authorized by
 *   membership and assignment under the group's access epoch. Citations
 *   carry source message ids and times only.
 *
 * Both cursors bind the access epoch: after a change, `access_changed`, and
 * the client starts again. The browsing screens are M2e's.
 */
export function createGroupMemoryRoutes(
  control: ControlDb,
  tenants: Pick<TenantPool, "read">,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{ requiredSchemaVersion: number }>,
) {
  const access = createMemoryAccessQueries(control, policy);
  const deps: Deps = {
    access,
    browse: { access, eligibility: createEligibilityQueries(control, policy) },
    tenants,
    logger,
  };
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:groupId/assignments", async (context) => {
    const started = performance.now();
    const result = await listAssignments(deps, context);
    const status =
      result.kind === "invalid_request" ? 400 : listStatus[result.kind];
    return respond(deps, context, result, status, started);
  });
  routes.get(
    "/:groupId/assignments/:assignmentId/memories",
    async (context) => {
      const started = performance.now();
      const result = await browseAssignment(deps, context);
      const status =
        result.kind === "invalid_request" ? 400 : browseStatus[result.kind];
      return respond(deps, context, result, status, started);
    },
  );
  return routes;
}
