import {
  CreateGroup,
  EmptyGroupAction,
  GroupsPage,
  type CreateGroupResult,
} from "@common/contracts/http/groups";
import type { ControlDb } from "@server/common/control-db/client";
import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import type { Clock } from "@server/common/platform/clock";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { createGroupMemberRoutes } from "./groups-members";
import { createGroupReplyableRoutes } from "./groups-replyable";
import { createGroupSelectionRoutes } from "./groups-selection";
import { groupBody, groupPage, groupResult } from "./groups-validation";

const createStatus = {
  created: 201,
  existing: 200,
  entitlement_required: 403,
  operation_conflict: 409,
  capacity_exhausted: 503,
} satisfies Record<CreateGroupResult["kind"], ContentfulStatusCode>;

export function createGroupsRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{
    invitationTtlMs: number;
    requiredSchemaVersion: number;
    capacityRetryAfterSeconds: number;
  }>,
  jobs: r<
    Pick<ReturnType<typeof createJobLifecycle>, "prepare" | "notifyEnqueued">
  >,
) {
  const groups = createGroupQueries(control, clock, policy, {
    prepare: (tenantId) =>
      jobs.prepare({
        kind: "provision_tenant",
        tenantId,
        idempotencyKey: `provision:${tenantId}`,
        priority: 0,
        payload: { tenantId },
      }),
    notify: (prepared, result) => jobs.notifyEnqueued(prepared, result),
  });
  const assignments = createAssignmentQueries(control, clock);
  const routes = new Hono<ApiEnvironment>();
  routes.use("*", async (context, next) => {
    if (context.req.method === "GET") return next();
    const query = groupPage(context, logger, EmptyGroupAction);
    return query instanceof Response ? query : next();
  });
  routes.get("/", async (context) => {
    const page = groupPage(context, logger, GroupsPage);
    if (page instanceof Response) return page;
    const result = await groups.list(context.get("actor").userId, page);
    return groupResult(context, logger, result, 200);
  });
  routes.post("/", async (context) => {
    const input = await groupBody(context, logger, CreateGroup);
    if (input instanceof Response) return input;
    const result = await groups.create(
      context.get("actor").userId,
      input,
      context.req.raw.signal,
    );
    if (result.kind === "capacity_exhausted")
      context.header("Retry-After", String(policy.capacityRetryAfterSeconds));
    return groupResult(
      context,
      logger,
      result,
      createStatus[result.kind],
      "groupId" in result ? result.groupId : undefined,
    );
  });
  routes.route(
    "/",
    createGroupMemberRoutes(groups, logger, policy.capacityRetryAfterSeconds),
  );
  routes.route("/", createGroupSelectionRoutes(assignments, logger));
  routes.route("/", createGroupReplyableRoutes(control, logger));
  return routes;
}
