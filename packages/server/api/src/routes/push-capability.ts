import type {
  InvalidPushRequest,
  PushCapabilityResult,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { createPushCapabilityMinter } from "../auth/push-capability";
import type { Env } from "../env";
import { PUSH_CAPABILITY_TTL_MS } from "../limits";

const status = {
  issued: 201,
  device_required: 409,
  unauthenticated: 401,
  invalid_request: 400,
} satisfies Record<
  PushCapabilityResult["kind"] | InvalidPushRequest["kind"],
  ContentfulStatusCode
>;

function respond(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  result: r<PushCapabilityResult | InvalidPushRequest>,
): Response {
  logger.info("push.capability_request", {
    requestId: context.get("requestId"),
    kind: result.kind,
  });
  return context.json(result, status[result.kind]);
}

/**
 * `POST /v2/devices/push-capability`: a capability for the caller's
 * registered device to create notification relay registrations. It takes no
 * input; the session names the device. Without a signing key the route does
 * not exist.
 */
export function createPushRoutes(
  env: r<Pick<Env, "PUSH_CAPABILITY_SIGNING_KEY">>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<ApiEnvironment>();
  if (env.PUSH_CAPABILITY_SIGNING_KEY === undefined) return routes;
  const mint = createPushCapabilityMinter(
    env.PUSH_CAPABILITY_SIGNING_KEY,
    clock,
    PUSH_CAPABILITY_TTL_MS,
  );
  routes.post("/push-capability", async (context) => {
    if (
      new URL(context.req.url).search !== "" ||
      (await context.req.text()) !== ""
    )
      return respond(context, logger, { kind: "invalid_request" });
    const actor = context.get("actor");
    if (actor.deviceId === null)
      return respond(context, logger, { kind: "device_required" });
    const issued = mint(actor.userId, actor.deviceId);
    logger.info("push.capability_issued", { deviceId: actor.deviceId });
    return respond(context, logger, { kind: "issued", ...issued });
  });
  return routes;
}
