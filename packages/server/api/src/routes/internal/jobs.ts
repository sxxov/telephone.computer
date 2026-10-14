import type { ControlDb } from "@server/common/control-db/client";
import { createMachineQueries } from "@server/common/control-db/queries/machines";
import { assignmentOrder } from "@server/common/jobs/assignment-order";
import { Hono } from "hono";
import { MACHINE_POOL_POLICY } from "../../limits";
import { checkpointHandler } from "./checkpoint";
import { claimHandler } from "./claim";
import { commitHandler } from "./commit";
import {
  workerCapability,
  type InternalJobDeps,
  type WorkerEnvironment,
} from "./common";
import { completeHandler } from "./complete";
import { failHandler } from "./fail";
import { groupSearchHandler } from "./group-search";
import { heartbeatHandler } from "./heartbeat";
import { memoryContextHandler } from "./memory-context";
import { redeemStreamTicketHandler } from "./redeem-stream-ticket";
import { sourceStatusHandler } from "./source-status";
import { suggestionHandler } from "./suggestion";
import { yieldHandler } from "./yield";

export type { InternalJobDeps } from "./common";

/** Worker calls on the private listener, mounted at `/internal/v2/jobs`. */
export function createInternalJobRoutes(
  deps: r<InternalJobDeps>,
  control: ControlDb,
) {
  const routes = new Hono<WorkerEnvironment>();
  routes.use(
    "/:jobId/*",
    workerCapability(
      deps,
      // Only the machine's assigned job is read here; the order matters to assignment, not to this check.
      createMachineQueries(
        control,
        assignmentOrder(MACHINE_POOL_POLICY.maxRunningHistoryJobsPerTenant),
      ),
    ),
  );
  routes.post("/:jobId/claim", claimHandler(deps));
  routes.post("/:jobId/heartbeat", heartbeatHandler(deps));
  routes.post("/:jobId/checkpoint", checkpointHandler(deps, control));
  routes.post("/:jobId/commit", commitHandler(deps, control));
  routes.post("/:jobId/complete", completeHandler(deps, control));
  routes.post("/:jobId/fail", failHandler(deps, control));
  routes.post("/:jobId/yield", yieldHandler(deps));
  routes.post("/:jobId/redeem-stream-ticket", redeemStreamTicketHandler(deps));
  routes.post("/:jobId/memory-context", memoryContextHandler(deps));
  routes.post("/:jobId/source-status", sourceStatusHandler(deps));
  routes.post("/:jobId/group-search", groupSearchHandler(deps));
  routes.post("/:jobId/suggestion", suggestionHandler(deps, control));
  return routes;
}
