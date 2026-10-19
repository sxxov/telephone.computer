import type {
  CreateInviteLinkResult,
  ListInviteLinksResult,
} from "@common/contracts/http/group-invite-links";
import {
  CreateInviteLink,
  InviteLinkParams,
} from "@common/contracts/http/group-invite-links";
import {
  EmptyGroupAction,
  GroupParams,
  GroupsPage,
  type RevokeInviteResult,
} from "@common/contracts/http/groups";
import type { createGroupQueries } from "@server/common/control-db/queries/groups";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import {
  groupBody,
  groupInput,
  groupPage,
  groupResult,
} from "./groups-validation";

type LinkQueries = Pick<
  ReturnType<typeof createGroupQueries>,
  "createInviteLink" | "listInviteLinks" | "revokeInviteLink"
>;
const createStatus = {
  created: 201,
  not_authorized: 403,
  seat_limit: 403,
} satisfies Record<CreateInviteLinkResult["kind"], ContentfulStatusCode>;
const listStatus = { listed: 200, not_authorized: 403 } satisfies Record<
  ListInviteLinksResult["kind"],
  ContentfulStatusCode
>;
const revokeStatus = {
  revoked: 200,
  existing: 200,
  not_authorized: 403,
} satisfies Record<RevokeInviteResult["kind"], ContentfulStatusCode>;

/**
 * The Space invite link routes: the owner or an admin makes, lists and
 * revokes a group's links. Joining with one is `POST /v2/groups/join`. A
 * link's token is in the create answer only and never in a log line.
 */
export function createGroupLinkRoutes(
  queries: r<LinkQueries>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:groupId/invite-links", async (context) => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const body = await groupBody(context, logger, CreateInviteLink);
    if (body instanceof Response) return body;
    const result = await queries.createInviteLink(
      context.get("actor").userId,
      path.groupId,
      context.req.raw.signal,
      body.token,
    );
    return groupResult(
      context,
      logger,
      result,
      createStatus[result.kind],
      path.groupId,
    );
  });
  routes.get("/:groupId/invite-links", async (context) => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const page = groupPage(context, logger, GroupsPage);
    if (page instanceof Response) return page;
    const result = await queries.listInviteLinks(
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
  routes.delete("/:groupId/invite-links/:linkId", async (context) => {
    const path = groupInput(
      context,
      logger,
      InviteLinkParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result = await queries.revokeInviteLink(
      context.get("actor").userId,
      path.groupId,
      path.linkId,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      logger,
      result,
      revokeStatus[result.kind],
      path.groupId,
    );
  });
  return routes;
}
