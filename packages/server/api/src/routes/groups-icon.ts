import {
  SetGroupIcon,
  type SetGroupIconResult,
} from "@common/contracts/http/group-icons";
import { GroupParams } from "@common/contracts/http/groups";
import type { createGroupQueries } from "@server/common/control-db/queries/groups";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { groupBody, groupInput, groupResult } from "./groups-validation";

const iconStatus = {
  changed: 200,
  existing: 200,
  not_authorized: 403,
} satisfies Record<SetGroupIconResult["kind"], ContentfulStatusCode>;

/** `PUT /v2/groups/{groupId}/icon`: the owner sets a group's preset icon, or takes it away. */
export function createGroupIconRoutes(
  queries: r<Pick<ReturnType<typeof createGroupQueries>, "setIcon">>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.put("/:groupId/icon", async (context) => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const input = await groupBody(context, logger, SetGroupIcon);
    if (input instanceof Response) return input;
    const result = await queries.setIcon(
      context.get("actor").userId,
      path.groupId,
      input,
      context.req.raw.signal,
    );
    return groupResult(
      context,
      logger,
      result,
      iconStatus[result.kind],
      path.groupId,
    );
  });
  return routes;
}
