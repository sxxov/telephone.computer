import {
  HistoryControlResult,
  ReadSpaceUsageResult,
  type SpaceUsage,
} from "@common/contracts/http/usage";
import type { Type } from "arktype";
import type { ApiClient, ApiRoute } from "../../api/client";
import { call } from "../groups/requests";
import { groupPath } from "../groups/routes";

/** What a member does to a Space's history (BP-04): the owner or an admin continues; any member pauses or resumes their own. */
export type HistoryAction = "continue" | "pause" | "resume";

function route<Req, Res extends Type>(
  method: ApiRoute<Req, Res>["method"],
  path: string,
  request: Type<Req> | null,
  response: Res,
): ApiRoute<Req, Res> {
  return { method, path, request, response };
}

/** The Space usage routes (`/v2/groups/{groupId}/usage` and `/history/{action}`). */
const usageRoutes = {
  read: (groupId: string) =>
    route("GET", `${groupPath(groupId)}/usage`, null, ReadSpaceUsageResult),
  control: (groupId: string, action: HistoryAction) =>
    route(
      "POST",
      `${groupPath(groupId)}/history/${action}`,
      null,
      HistoryControlResult,
    ),
};

/** The Space's usage cache key: under the account's groups, so a `group_usage` feed entry refreshes it (C120). */
export function usageKey(userId: string, groupId: string) {
  return ["groups", userId, "usage", groupId] as const;
}

/** Why a usage call gave no usage: the caller is not a member, or may not make this change. */
class UsageRefused extends Error {
  constructor() {
    super("Space usage not authorized");
    this.name = "UsageRefused";
  }
}

/** The usage a call answered, as the contract's body; not authorized throws `UsageRefused`. */
function usageOf(
  body: r<
    SpaceUsage | { kind: "not_authorized" } | { kind: "unauthenticated" }
  >,
): SpaceUsage {
  if (body.kind === "usage") return body;
  throw new UsageRefused();
}

/** One Space's message usage and where its history stands. */
export async function readSpaceUsage(
  client: ApiClient,
  groupId: string,
  signal?: AbortSignal,
): Promise<SpaceUsage> {
  return usageOf(
    await call(client, usageRoutes.read(groupId), undefined, signal),
  );
}

/** Continues, pauses or resumes a Space's history; the answer is the Space's usage after the change. */
export async function controlSpaceHistory(
  client: ApiClient,
  groupId: string,
  action: HistoryAction,
): Promise<SpaceUsage> {
  return usageOf(
    await call(client, usageRoutes.control(groupId, action), undefined),
  );
}
