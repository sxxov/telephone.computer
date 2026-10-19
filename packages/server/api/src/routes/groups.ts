import {
  EmptyGroupAction,
  GroupParams,
  GroupsPage,
  type DeleteGroupResult,
} from "@common/contracts/http/groups";
import type { ControlDb } from "@server/common/control-db/client";
import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import {
  createGroupQueries,
  type InviteEmails,
} from "@server/common/control-db/queries/groups";
import type { Clock } from "@server/common/platform/clock";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { createLogger } from "@server/common/platform/logger";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { createGroupRoute, type SpaceReadyWait } from "./groups-create";
import { createGroupIconRoutes } from "./groups-icon";
import { createGroupInvitationRoutes } from "./groups-invitations";
import { createGroupLinkRoutes } from "./groups-links";
import { createGroupMemberRoutes } from "./groups-members";
import { createGroupReplyableRoutes } from "./groups-replyable";
import { createGroupSelectionRoutes } from "./groups-selection";
import { createGroupUsageRoutes } from "./groups-usage";
import {
  groupBody,
  groupInput,
  groupPage,
  groupResult,
} from "./groups-validation";

const deleteStatus = {
  deleted: 200,
  existing: 200,
  not_authorized: 403,
} satisfies Record<DeleteGroupResult["kind"], ContentfulStatusCode>;

/** The owner deletes a paid group (P3-14); free groups are local filters and never reach the server. */
function deleteGroup(
  groups: r<Pick<ReturnType<typeof createGroupQueries>, "delete">>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return async (context: Context<ApiEnvironment>): Promise<Response> => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const body = await groupBody(context, logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await groups.delete(
      context.get("actor").userId,
      path.groupId,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      logger,
      result,
      deleteStatus[result.kind],
      path.groupId,
    );
  };
}

/** The invite emails' jobs (C137): one `send_invite_email` per round of an invite, keyed by the round. */
function inviteEmailJobs(
  jobs: r<
    Pick<ReturnType<typeof createJobLifecycle>, "prepare" | "notifyEnqueued">
  >,
): InviteEmails {
  return {
    prepare: (invitationId, sentAt) =>
      jobs.prepare({
        kind: "send_invite_email",
        idempotencyKey: `send_invite_email:${invitationId}:${String(sentAt)}`,
        priority: 0,
        payload: { invitationId, sentAt },
      }),
    notify: (prepared, result) => jobs.notifyEnqueued(prepared, result),
  };
}

export function createGroupsRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{
    invitationTtlMs: number;
    inviteLinkTtlMs: number;
    inviteLinkMaxUses: number;
    requiredSchemaVersion: number;
    capacityRetryAfterSeconds: number;
  }>,
  jobs: r<
    Pick<ReturnType<typeof createJobLifecycle>, "prepare" | "notifyEnqueued">
  >,
  ready: r<SpaceReadyWait>,
  /** An email provider is set: each invite also enqueues its email job (C137). */
  inviteEmails = false,
) {
  const groups = createGroupQueries(
    control,
    clock,
    policy,
    {
      prepare: (tenantId) =>
        jobs.prepare({
          kind: "provision_tenant",
          tenantId,
          idempotencyKey: `provision:${tenantId}`,
          priority: 0,
          payload: { tenantId },
        }),
      notify: (prepared, result) => jobs.notifyEnqueued(prepared, result),
    },
    inviteEmails ? inviteEmailJobs(jobs) : null,
  );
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
  routes.post(
    "/",
    createGroupRoute(
      groups,
      ready,
      clock,
      logger,
      policy.capacityRetryAfterSeconds,
    ),
  );
  routes.delete("/:groupId", deleteGroup(groups, logger));
  routes.route(
    "/",
    createGroupInvitationRoutes(
      groups,
      logger,
      policy.capacityRetryAfterSeconds,
    ),
  );
  routes.route(
    "/",
    createGroupMemberRoutes(groups, logger, policy.capacityRetryAfterSeconds),
  );
  routes.route("/", createGroupLinkRoutes(groups, logger));
  routes.route("/", createGroupIconRoutes(groups, logger));
  routes.route("/", createGroupSelectionRoutes(assignments, logger));
  routes.route("/", createGroupReplyableRoutes(control, logger));
  routes.route("/", createGroupUsageRoutes(control, clock, logger));
  return routes;
}
