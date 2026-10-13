import {
  GroupParams,
  ReplyablePage,
  type ListReplyableResult,
} from "@common/contracts/http/groups";
import type { ControlDb } from "@server/common/control-db/client";
import { listReplyableTargets } from "@server/common/control-db/queries/replyable-targets";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { groupInput, groupPage, groupResult } from "./groups-validation";

const listStatus = {
  replyable: 200,
  not_authorized: 403,
  access_changed: 409,
  invalid_request: 400,
} satisfies Record<
  ListReplyableResult["kind"] | "invalid_request",
  ContentfulStatusCode
>;

/**
 * `GET /v2/groups/{groupId}/replyable?chatKey=&from=&to=&cursor=&limit=`: a
 * chat's replyable targets in a time range with its processing watermark
 * (P2-06, S01, S11, S12). One control-DB read; it never waits for a model.
 */
export function createGroupReplyableRoutes(
  control: ControlDb,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:groupId/replyable", async (context) => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const page = groupPage(context, logger, ReplyablePage);
    if (page instanceof Response) return page;
    const result = await listReplyableTargets(control, {
      actor: context.get("actor").userId,
      groupId: path.groupId,
      page,
    });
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
