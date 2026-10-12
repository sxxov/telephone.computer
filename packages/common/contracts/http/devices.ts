import { type } from "arktype";
import { OpaqueId } from "../source";
import { Unauthenticated } from "./errors";

export const RegisterDevice = type({
  "+": "reject",
  installationId: OpaqueId,
});
export type RegisterDevice = typeof RegisterDevice.infer;

export const RegisterDeviceResult = type({
  "+": "reject",
  kind: "'registered'",
  deviceId: OpaqueId,
})
  .or({
    "+": "reject",
    kind: "'confirmed'",
    deviceId: OpaqueId,
  })
  .or({
    "+": "reject",
    kind: "'session_bound_to_other_device'",
  })
  .or({
    "+": "reject",
    kind: "'device_revoked'",
  })
  .or(Unauthenticated);
export type RegisterDeviceResult = typeof RegisterDeviceResult.infer;

export const InvalidDeviceRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidDeviceRequest = typeof InvalidDeviceRequest.infer;
