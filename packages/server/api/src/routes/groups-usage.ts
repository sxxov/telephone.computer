import { EmptyGroupAction, GroupParams } from "@common/contracts/http/groups";
import {
  HistoryControlParams,
  type HistoryControlResult,
  type ReadSpaceUsageResult,
} from "@common/contracts/http/usage";
import type { ControlDb } from "@server/common/control-db/client";
import {
  controlSpaceHistory,
  readSpaceUsage,
  type UsageResult,
} from "@server/common/control-db/queries/space-history";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ApiEnvironment } from "../app";
import {
  groupBody,
  groupInput,
  groupPage,
  groupResult,
} from "./groups-validation";

/** The contract's body for a query's answer: the end of the period as a date. */
function bodyOf(result: r<UsageResult>): ReadSpaceUsageResult {
  return result.kind === "not_authorized"
    ? result
    : {
        kind: "usage",
        ...result.usage,
        resetsAt: new Date(result.usage.resetsAt).toISOString(),
      };
}

/**
 * A Space's message usage and the controls on its history (BP-04, C134):
 * - `GET /v2/groups/{groupId}/usage`: any member reads the period's quota, what live and history have used, the
 *   import gift and where history stands (running, paused by itself, paused by the member, exhausted);
 * - `POST /v2/groups/{groupId}/history/{continue|pause|resume}`: the owner or an admin lets history use the rest of
 *   the period; a member pauses or resumes their own history. Each answers the usage after the change.
 * One control-DB read or batch; none waits for a model.
 */
export function createGroupUsageRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.get("/:groupId/usage", async (context) => {
    const path = groupInput(context, logger, GroupParams, context.req.param());
    if (path instanceof Response) return path;
    const query = groupPage(context, logger, EmptyGroupAction);
    if (query instanceof Response) return query;
    const result = await readSpaceUsage(control, {
      actor: context.get("actor").userId,
      groupId: path.groupId,
      now: clock.now(),
    });
    return groupResult(
      context,
      logger,
      bodyOf(result),
      result.kind === "usage" ? 200 : 403,
      path.groupId,
    );
  });
  routes.post("/:groupId/history/:action", async (context) => {
    const path = groupInput(
      context,
      logger,
      HistoryControlParams,
      context.req.param(),
    );
    if (path instanceof Response) return path;
    const body = await groupBody(context, logger, EmptyGroupAction);
    if (body instanceof Response) return body;
    const result: HistoryControlResult | UsageResult =
      await controlSpaceHistory(
        control,
        {
          actor: context.get("actor").userId,
          groupId: path.groupId,
          action: path.action,
          now: clock.now(),
        },
        context.req.raw.signal,
      );
    return groupResult(
      context,
      logger,
      "usage" in result ? bodyOf(result) : result,
      result.kind === "usage" ? 200 : 403,
      path.groupId,
    );
  });
  return routes;
}
