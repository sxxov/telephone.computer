import {
  EmptyGroupAction,
  GroupParams,
  GroupsPage,
  ReceivedInvitationParams,
  type DeclineInvitationResult,
  type ListGroupInvitationsResult,
} from "@common/contracts/http/groups";
import type { createGroupQueries } from "@server/common/control-db/queries/groups";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { joinStatus } from "./groups-members";
import {
  groupBody,
  groupInput,
  groupPage,
  groupResult,
} from "./groups-validation";

type InvitationQueries = Pick<
  ReturnType<typeof createGroupQueries>,
  | "listInvitations"
  | "receivedInvitations"
  | "acceptInvitation"
  | "declineInvitation"
>;
const listStatus = { listed: 200, not_authorized: 403 } satisfies Record<
  ListGroupInvitationsResult["kind"],
  ContentfulStatusCode
>;
const declineStatus = {
  declined: 200,
  existing: 200,
  invalid_invitation: 403,
} satisfies Record<DeclineInvitationResult["kind"], ContentfulStatusCode>;

/**
 * Invites matched to the invitee's sign-in email (C137). The owner or an admin lists a Space's unanswered invites
 * (`POST /:groupId/invitations` sends them and `DELETE` revokes one, in `groups-members.ts`); the invitee lists the
 * invites for the address they signed in with and accepts or declines one. No address is ever logged.
 */
export function createGroupInvitationRoutes(
  queries: r<InvitationQueries>,
  logger: r<ReturnType<typeof createLogger>>,
  capacityRetryAfterSeconds: number,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.get("/invitations", async (context) => {
    const page = groupPage(context, logger, GroupsPage);
    if (page instanceof Response) return page;
    const result = await queries.receivedInvitations(
      context.get("actor").userId,
      context.get("actorUser"),
      page,
    );
    return groupResult(context, logger, result, 200);
  });
  routes.post("/invitations/:invitationId/accept", async (context) => {
    const path = groupInput(
      context,
      logger,
      ReceivedInvitationParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await queries.acceptInvitation(
      context.get("actor").userId,
      context.get("actorUser"),
      path.invitationId,
      context.req.raw.signal,
    );
    if (result.kind === "capacity_exhausted")
      context.header("Retry-After", String(capacityRetryAfterSeconds));
    return groupResult(
      context,
      logger,
      result,
      joinStatus[result.kind],
      "groupId" in result ? result.groupId : undefined,
    );
  });
  routes.post("/invitations/:invitationId/decline", async (context) => {
    const path = groupInput(
      context,
      logger,
      ReceivedInvitationParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await queries.declineInvitation(
      context.get("actorUser"),
      path.invitationId,
      context.req.raw.signal,
    );
    return groupResult(context, logger, result, declineStatus[result.kind]);
  });
  routes.get("/:groupId/invitations", async (context) => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const page = groupPage(context, logger, GroupsPage);
    if (page instanceof Response) return page;
    const result = await queries.listInvitations(
      context.get("actor").userId,
      path.groupId,
      page,
    );
    return groupResult(
      context,
      logger,
      result,
      listStatus[result.kind],
      path.groupId,
    );
  });
  return routes;
}
