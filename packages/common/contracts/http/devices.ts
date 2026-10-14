import { type } from "arktype";
import { DEVICE_PAGE_DEFAULT, DEVICE_PAGE_MAX } from "../limits";
import { OpaqueId, SafeNonnegativeRevision } from "../source";
import { Unauthenticated } from "./errors";

const PageLimit = type("string.numeric.parse").narrow(
  (value) => Number.isInteger(value) && value >= 1 && value <= DEVICE_PAGE_MAX,
);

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

export const DeviceParams = type({ "+": "reject", deviceId: OpaqueId });

/**
 * `GET /v2/devices?after=&limit=`: the reader's devices that are not
 * revoked, oldest first; `after` is the last device id of the previous page.
 */
export const DevicesPage = type({
  "+": "reject",
  "after?": OpaqueId,
  limit: PageLimit.default(String(DEVICE_PAGE_DEFAULT)),
});
export type DevicesPage = typeof DevicesPage.infer;

/**
 * One page of the reader's devices: when each was registered, and whether it
 * is the device asking. `next` continues the list.
 */
export const ListDevicesResult = type({
  "+": "reject",
  kind: "'devices'",
  items: type({
    "+": "reject",
    deviceId: OpaqueId,
    createdAt: SafeNonnegativeRevision,
    current: "boolean",
  })
    .array()
    .atMostLength(DEVICE_PAGE_MAX),
  next: OpaqueId.or("null"),
}).or(Unauthenticated);
export type ListDevicesResult = typeof ListDevicesResult.infer;

/**
 * `DELETE /v2/devices/{deviceId}`: `revoked` signs the device out (its
 * sessions end, its upload locks expire) and tells the reader's devices
 * through the change feed; `existing` means it was already revoked;
 * `unknown_device` means the reader has no such device. A device may revoke
 * itself.
 */
export const RevokeDeviceResult = type({ "+": "reject", kind: "'revoked'" })
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'existing'" })
  .or({ "+": "reject", kind: "'unknown_device'" })
  .or(Unauthenticated);
export type RevokeDeviceResult = typeof RevokeDeviceResult.infer;

export const InvalidDeviceRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidDeviceRequest = typeof InvalidDeviceRequest.infer;
