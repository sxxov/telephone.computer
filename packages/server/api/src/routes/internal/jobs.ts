import type { ControlDb } from "@server/common/control-db/client";
import { Hono } from "hono";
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
import { heartbeatHandler } from "./heartbeat";
import { redeemStreamTicketHandler } from "./redeem-stream-ticket";
import { yieldHandler } from "./yield";

export type { InternalJobDeps } from "./common";

/** Worker calls on the private listener, mounted at `/internal/v2/jobs`. */
export function createInternalJobRoutes(
  deps: r<InternalJobDeps>,
  control: ControlDb,
) {
  const routes = new Hono<WorkerEnvironment>();
  routes.use("/:jobId/*", workerCapability(deps));
  routes.post("/:jobId/claim", claimHandler(deps));
  routes.post("/:jobId/heartbeat", heartbeatHandler(deps));
  routes.post("/:jobId/checkpoint", checkpointHandler(deps, control));
  routes.post("/:jobId/commit", commitHandler(deps, control));
  routes.post("/:jobId/complete", completeHandler(deps));
  routes.post("/:jobId/fail", failHandler(deps));
  routes.post("/:jobId/yield", yieldHandler(deps));
  routes.post("/:jobId/redeem-stream-ticket", redeemStreamTicketHandler(deps));
  return routes;
}
