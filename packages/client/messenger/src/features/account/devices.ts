import {
  ListDevicesResult,
  RevokeDeviceResult,
} from "@common/contracts/http/devices";
import { DEVICE_PAGE_MAX } from "@common/contracts/limits";
import { OpaqueId } from "@common/contracts/source";
import { ApiError, type ApiClient } from "../../api/client";
import { route } from "../../api/routes";
import { deadline } from "../../api/deadline";
import { DEVICES_READ_MS } from "../../limits";
import { SESSION_ENDED, couldNotReach, updateTheApp } from "../../lib/copy";
import type { Timers } from "../../timers";

/** One of the account's devices that is not revoked. */
export type Device = {
  readonly deviceId: string;
  readonly createdAt: number;
  /** The model the device reported, such as "Pixel 8"; null when it reported none. */
  readonly model: string | null;
  /** When the device was last heard from (at least when it was added). */
  readonly lastActiveAt: number;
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

/**
 * The same page within `DEVICES_READ_MS`: a read that is not answered by then throws (the query then retries once and
 * says it could not read the devices), so the Devices group never shimmers for the full request budget.
 */
export async function readDevicesWithin(
  client: ApiClient,
  after: string | null,
  signal?: AbortSignal,
  timers?: r<Timers>,
): Promise<DevicesPage> {
  const limit = deadline(DEVICES_READ_MS, { timers, outer: signal });
  try {
    return await readDevicesPage(client, after, limit.signal);
  } finally {
    limit.clear();
  }
}

/** One page of the account's devices; an answer the app cannot use throws. */
async function readDevicesPage(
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
          model: item.model,
          lastActiveAt: item.lastActiveAt,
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

/**
 * A device in the list, in words: this phone is "This phone" (a title is a fixed product word, never an
 * identifier in brackets, AD2-17; the row's second line says "This device"), another is named by its model
 * ("iPhone 17"), and one that reported none by when it was added ("Phone added 4 Oct 2026").
 */
export function deviceName(
  device: r<Device>,
  date: (ms: number) => string,
): string {
  if (device.current) return "This phone";
  return device.model ?? `Phone added ${date(device.createdAt)}`;
}

/** The devices with this phone first, the others in the order they came (AD2-17): one order on both platforms. */
export function thisPhoneFirst(devices: readonly Device[]): readonly Device[] {
  return [
    ...devices.filter((device: Device) => device.current),
    ...devices.filter((device: Device) => !device.current),
  ];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Past this long ago, "Last active" names the day. */
const AGO_MAX_DAYS = 30;

/**
 * When another device was last active, as a person says it: "just now",
 * "12m ago", "2h ago", "3d ago", and past a month, the date.
 */
export function lastActiveText(
  device: r<Device>,
  now: number,
  date: (ms: number) => string,
): string {
  const ago = Math.max(0, now - device.lastActiveAt);
  if (ago < MINUTE) return "Last active just now";
  if (ago < HOUR) return `Last active ${String(Math.floor(ago / MINUTE))}m ago`;
  if (ago < DAY) return `Last active ${String(Math.floor(ago / HOUR))}h ago`;
  if (ago < AGO_MAX_DAYS * DAY)
    return `Last active ${String(Math.floor(ago / DAY))}d ago`;
  return `Last active ${date(device.lastActiveAt)}`;
}

/** The confirmation's title before a device is revoked: "Revoke this phone?", "Revoke iPhone 17?". */
export function revokeTitle(
  device: r<Device>,
  date: (ms: number) => string,
): string {
  if (device.current) return "Revoke this phone?";
  return device.model === null
    ? `Revoke the phone added ${date(device.createdAt)}?`
    : `Revoke ${device.model}?`;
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
      return SESSION_ENDED;
  }
}

/** A failed device request, in words. */
export function deviceErrorText(error: unknown): string {
  if (error instanceof DeviceSessionError)
    return error.kind === "unauthenticated"
      ? SESSION_ENDED
      : updateTheApp("manage devices");
  return couldNotReach("the account service");
}

/**
 * Why the devices could not be read, for the footer under the group's failed row, which has its own Try again: the
 * reason alone, never the same two words twice.
 */
export function deviceReadFailureText(error: unknown): string {
  return deviceErrorText(error).replace(/ Try again\.$/u, "");
}
