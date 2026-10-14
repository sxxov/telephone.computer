import {
  DeviceParams,
  DevicesPage,
  RegisterDevice,
  type InvalidDeviceRequest,
  type ListDevicesResult,
  type RegisterDeviceResult,
  type RevokeDeviceResult,
} from "@common/contracts/http/devices";
import type { ControlDb } from "@server/common/control-db/client";
import { createDeviceQueries } from "@server/common/control-db/queries/devices";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";

const EMPTY = type({ "+": "reject" });
const DeviceAction = type({
  "+": "reject",
  params: EMPTY,
  query: EMPTY,
  body: RegisterDevice,
});
const DeviceList = type({
  "+": "reject",
  params: EMPTY,
  query: DevicesPage,
  body: EMPTY,
});
const DeviceRevocation = type({
  "+": "reject",
  params: DeviceParams,
  query: EMPTY,
  body: EMPTY,
});
const invalidRequest: r<InvalidDeviceRequest> = { kind: "invalid_request" };
const status = {
  registered: 201,
  confirmed: 200,
  session_bound_to_other_device: 409,
  device_revoked: 403,
  unauthenticated: 401,
} satisfies Record<RegisterDeviceResult["kind"], ContentfulStatusCode>;
const revokeStatus = {
  revoked: 200,
  existing: 200,
  unknown_device: 404,
  unauthenticated: 401,
} satisfies Record<RevokeDeviceResult["kind"], ContentfulStatusCode>;

type DeviceAnswer =
  | RegisterDeviceResult
  | ListDevicesResult
  | RevokeDeviceResult
  | InvalidDeviceRequest;

function deviceResult(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  result: r<DeviceAnswer>,
  code: ContentfulStatusCode,
  deviceId?: string,
): Response {
  logger.info("device.request", {
    requestId: context.get("requestId"),
    kind: result.kind,
    ...(deviceId === undefined ? {} : { deviceId }),
  });
  return context.json(result, code);
}

/** Validates a request's path, query and body once, against one schema; anything else answers 400. */
async function deviceInput<S extends Type>(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  schema: S,
): Promise<S["infer"] | Response> {
  const text = await context.req.text();
  let body: unknown = {};
  try {
    if (text.length !== 0) body = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      return deviceResult(context, logger, invalidRequest, 400);
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1))
    return deviceResult(context, logger, invalidRequest, 400);
  const input = schema({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors
    ? deviceResult(context, logger, invalidRequest, 400)
    : input;
}

export function createDevicesRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const devices = createDeviceQueries(control, clock);
  const routes = new Hono<ApiEnvironment>();
  routes.post("/", async (context) => {
    const input = await deviceInput(context, logger, DeviceAction);
    if (input instanceof Response) return input;
    const actor = context.get("actor");
    const result = await devices.register(
      actor.userId,
      actor.sessionId,
      input.body,
      context.req.raw.signal,
    );
    return deviceResult(context, logger, result, status[result.kind]);
  });
  routes.get("/", async (context) => {
    const input = await deviceInput(context, logger, DeviceList);
    if (input instanceof Response) return input;
    const actor = context.get("actor");
    const result = await devices.list(
      actor.userId,
      actor.deviceId,
      input.query,
    );
    return deviceResult(context, logger, result, 200);
  });
  routes.delete("/:deviceId", async (context) => {
    const input = await deviceInput(context, logger, DeviceRevocation);
    if (input instanceof Response) return input;
    const result = await devices.revoke(
      context.get("actor").userId,
      input.params.deviceId,
      context.req.raw.signal,
    );
    return deviceResult(
      context,
      logger,
      result,
      revokeStatus[result.kind],
      input.params.deviceId,
    );
  });
  return routes;
}
