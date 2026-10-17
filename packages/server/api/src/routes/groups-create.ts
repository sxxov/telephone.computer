import {
  CreateGroup,
  type CreateGroupResult,
} from "@common/contracts/http/groups";
import type { createGroupQueries } from "@server/common/control-db/queries/groups";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import type { JobSettlements } from "../schedulers/job-settlements";
import { groupBody, groupResult } from "./groups-validation";

const createStatus = {
  created: 201,
  existing: 200,
  entitlement_required: 403,
  operation_conflict: 409,
  capacity_exhausted: 503,
  unknown_chat: 400,
} satisfies Record<CreateGroupResult["kind"], ContentfulStatusCode>;

/** What a new Space's request waits for: the tenant database its owner needs, made on this replica. */
export type SpaceReadyWait = {
  readonly settlements: Pick<JobSettlements, "completion">;
  readonly waitMs: number;
};

type GroupQueries = Pick<
  ReturnType<typeof createGroupQueries>,
  "create" | "readStatus"
>;
type Created = Extract<CreateGroupResult, { groupId: string }>;

/**
 * A Space still provisioning when it was created: waits up to `waitMs` for this replica to finish its
 * tenant database, then reads the Space once more. The wake-up is only a hint; the row decides, so a job
 * run by another replica, or one that finished before the wait began, is still seen (AP-01).
 */
async function activeWhenReady(
  groups: r<Pick<GroupQueries, "readStatus">>,
  ready: r<SpaceReadyWait>,
  actor: string,
  created: r<Created>,
  signal: AbortSignal,
): Promise<r<Created>> {
  const stop = new AbortController();
  const budget = AbortSignal.any([
    signal,
    AbortSignal.timeout(ready.waitMs),
    stop.signal,
  ]);
  // Subscribe before the read, so a job that finishes between the two wakes this wait.
  const woke = ready.settlements.completion("provision_tenant", actor, budget);
  try {
    let current = await groups.readStatus(actor, created.groupId);
    if (current?.status === "provisioning") {
      await woke;
      current = await groups.readStatus(actor, created.groupId);
    }
    return current === null
      ? created
      : {
          ...created,
          status: current.status,
          accessEpoch: current.accessEpoch,
        };
  } finally {
    stop.abort();
  }
}

/** `POST /v2/groups`: the Space with its first chats in one batch, answered active when its database is ready in time (C131). */
export function createGroupRoute(
  groups: r<GroupQueries>,
  ready: r<SpaceReadyWait>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  capacityRetryAfterSeconds: number,
) {
  return async (context: Context<ApiEnvironment>): Promise<Response> => {
    const input = await groupBody(context, logger, CreateGroup);
    if (input instanceof Response) return input;
    const actor = context.get("actor").userId;
    const signal = context.req.raw.signal;
    const created: r<CreateGroupResult> = await groups.create(
      actor,
      input,
      signal,
    );
    if (created.kind === "capacity_exhausted")
      context.header("Retry-After", String(capacityRetryAfterSeconds));
    let result = created;
    if (
      (created.kind === "created" || created.kind === "existing") &&
      created.status === "provisioning"
    ) {
      const started = clock.now();
      const waited = await activeWhenReady(
        groups,
        ready,
        actor,
        created,
        signal,
      );
      logger.info("group.create_wait", {
        requestId: context.get("requestId"),
        groupId: waited.groupId,
        state: waited.status,
        durationMs: clock.now() - started,
      });
      result = waited;
    }
    return groupResult(
      context,
      logger,
      result,
      createStatus[result.kind],
      "groupId" in result ? result.groupId : undefined,
    );
  };
}
