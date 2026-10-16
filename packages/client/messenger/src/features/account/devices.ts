import {
  ListDevicesResult,
  RevokeDeviceResult,
} from "@common/contracts/http/devices";
import { DEVICE_PAGE_MAX } from "@common/contracts/limits";
import { OpaqueId } from "@common/contracts/source";
import { ApiError, type ApiClient } from "../../api/client";
import { route } from "../../api/routes";

/** One of the account's devices that is not revoked. */
export type Device = {
  readonly deviceId: string;
  readonly createdAt: number;
  /** Whether it is this phone. */
  readonly current: boolean;
};
export type DevicesPage = {
  readonly items: readonly Device[];
  readonly next: string | null;
};
/** What revoking a device answered; `signed_out` when this phone's session had already ended. */
export type RevokeOutcome =
  "revoked" | "existing" | "unknown_device" | "signed_out";

/** A device call this phone's session could not make; the API events handle it. */
class DeviceSessionError extends Error {
  readonly kind: "unauthenticated" | "upgrade_required";

  constructor(kind: DeviceSessionError["kind"]) {
    super(`Device request ${kind}`);
    this.name = "DeviceSessionError";
    this.kind = kind;
  }
}

const deviceRoutes = {
  /** A page of the account's devices after `after`, oldest first. */
  list: (after: string | null) => {
    const search = new URLSearchParams({ limit: String(DEVICE_PAGE_MAX) });
    if (after !== null) search.set("after", after);
    return route(
      "GET",
      `/v2/devices?${search.toString()}`,
      null,
      ListDevicesResult,
    );
  },
  revoke: (deviceId: string) =>
    route(
      "DELETE",
      `/v2/devices/${encodeURIComponent(OpaqueId.assert(deviceId))}`,
      null,
      RevokeDeviceResult,
    ),
};

/** One page of the account's devices; an answer the app cannot use throws. */
export async function readDevicesPage(
  client: ApiClient,
  after: string | null,
  signal?: AbortSignal,
): Promise<DevicesPage> {
  const result = await client.call(deviceRoutes.list(after), undefined, signal);
  switch (result.kind) {
    case "response":
      if (result.body.kind !== "devices")
        throw new DeviceSessionError("unauthenticated");
      // Declared fields only: the cache keeps no field this app did not read.
      return {
        items: result.body.items.map((item: r<Device>) => ({
          deviceId: item.deviceId,
          createdAt: item.createdAt,
          current: item.current,
        })),
        next: result.body.next,
      };
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
    case "upgrade_required":
      throw new DeviceSessionError(result.kind);
  }
}

/** What this phone forgets once it revoked itself. */
export type LocalIdentity = {
  /** Its session, as signing out forgets it. */
  readonly forgetSession: () => Promise<void>;
  /** Its installation id, so signing in again registers a new device (P3-14). */
  readonly forgetInstallation: () => Promise<void>;
};

/**
 * Revokes one of the account's devices. When that was this phone, it also
 * forgets its session and its installation id: the revoked device stays
 * revoked, and the next sign-in registers a new one.
 */
export async function revokeDevice(
  client: ApiClient,
  device: r<Device>,
  local: r<LocalIdentity>,
): Promise<RevokeOutcome> {
  const outcome = await revokeOnServer(client, device.deviceId);
  if (device.current && outcome === "revoked")
    await Promise.all([local.forgetSession(), local.forgetInstallation()]);
  return outcome;
}

async function revokeOnServer(
  client: ApiClient,
  deviceId: string,
): Promise<RevokeOutcome> {
  const result = await client.call(deviceRoutes.revoke(deviceId), undefined);
  switch (result.kind) {
    case "response":
      return result.body.kind === "unauthenticated"
        ? "signed_out"
        : result.body.kind;
    case "unsupported":
      throw new ApiError("invalid_response", result.status);
    case "unauthenticated":
      return "signed_out";
    case "upgrade_required":
      throw new DeviceSessionError(result.kind);
  }
}

/** A device in the list, in words. */
export function deviceName(
  device: r<Device>,
  date: (ms: number) => string,
): string {
  return device.current
    ? "This phone"
    : `Phone added ${date(device.createdAt)}`;
}

/** The confirmation's title before a device is revoked: "Revoke this phone?". */
export function revokeTitle(
  device: r<Device>,
  date: (ms: number) => string,
): string {
  return device.current
    ? "Revoke this phone?"
    : `Revoke the phone added ${date(device.createdAt)}?`;
}

/** What revoking a device does, in the confirmation. */
export const REVOKE_MESSAGE = "It will be signed out of your account.";

/** The answer to a revocation, in words; "" when nothing needs saying. */
export function revokeText(outcome: RevokeOutcome | undefined): string {
  switch (outcome) {
    case undefined:
      return "";
    case "revoked":
    case "existing":
      return "That phone is signed out.";
    case "unknown_device":
      return "This device is not on your account any more.";
    case "signed_out":
      return "Your session ended. Sign in again.";
  }
}

/** A failed device request, in words. */
export function deviceErrorText(error: unknown): string {
  if (error instanceof DeviceSessionError)
    return error.kind === "unauthenticated"
      ? "Your session ended. Sign in again."
      : "Update the app to manage devices.";
  return "Could not reach the account service. Try again.";
}
