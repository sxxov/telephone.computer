import {
  type DeviceRegistrationsRevoked,
  type InvalidPushRequest,
} from "@common/contracts/http/push";
import { OpaqueId } from "@common/contracts/source";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { RelayEnvironment } from "../app";
import type { Registrations } from "../registrations";

const status = {
  device_revoked: 200,
  unauthenticated: 401,
  invalid_request: 400,
} satisfies Record<
  DeviceRegistrationsRevoked["kind"] | InvalidPushRequest["kind"],
  ContentfulStatusCode
>;

/**
 * `DELETE /v2/devices/{deviceId}`: the API revoked the device (P3-14), so
 * every registration it made is revoked (M4b). The API signs the request;
 * it takes no body.
 */
export function createDeviceRoutes(
  registrations: r<Registrations>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<RelayEnvironment>();
  routes.delete("/:deviceId", async (context) => {
    const deviceId = context.req.param("deviceId");
    const malformed =
      new URL(context.req.url).search !== "" ||
      (await context.req.text()) !== "" ||
      !OpaqueId.allows(deviceId);
    const result: DeviceRegistrationsRevoked | InvalidPushRequest = malformed
      ? { kind: "invalid_request" }
      : await registrations.revokeDevice(
          deviceId,
          context.req.header("authorization"),
          context.req.raw.signal,
        );
    logger.info("registration.request", {
      requestId: context.get("requestId"),
      kind: result.kind,
    });
    return context.json(result, status[result.kind]);
  });
  return routes;
}
