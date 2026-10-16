import {
  DeviceRegistrationsRevoked,
  DoorbellRung,
} from "@common/contracts/http/push";
import { parseResponse } from "@common/contracts/parse-response";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import {
  createDeviceRevocationMinter,
  createFeedDoorbellMinter,
} from "../auth/push-capability";
import type { Env } from "../env";
import {
  PUSH_DOORBELL_TTL_MS,
  PUSH_REVOCATION_TTL_MS,
  RELAY_REQUEST_TIMEOUT_MS,
} from "../limits";

type RelayOptions = {
  /** The relay's origin as the API reaches it (NOTIFICATION_RELAY_URL). */
  origin: string;
  /** The key that signs push capabilities; the relay holds its public half. */
  signingKey: string;
  revocationTtlMs: number;
  doorbellTtlMs: number;
  requestTimeoutMs: number;
};

/** What the relay did for one doorbell: devices it was accepted for, and devices it failed for. */
type DoorbellResult = { devices: number; failed: number };

/** The notification relay as the API calls it: content-free, by device id only. */
export interface NotificationRelay {
  /** Revokes every registration of a device the API revoked; returns how many the relay revoked. */
  revokeDevice(
    userId: string,
    deviceId: string,
    signal: AbortSignal,
  ): Promise<number>;
  /**
   * Asks the relay to send every device of a user a payload-free doorbell,
   * because the user's change feed moved (M4d, C120). Best effort: a refusal
   * throws, and the caller does not retry.
   */
  ringUser(userId: string, signal: AbortSignal): Promise<DoorbellResult>;
}

/** The relay's JSON answer, or a code for a body that is not JSON. */
async function answer(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new AppError("relay_answer_invalid", { cause: error });
  }
}

/**
 * Calls the relay's `DELETE /v2/devices/{deviceId}` with a revocation the API
 * signs (M4b), and `POST /v2/doorbells` with a doorbell it signs (M4d). The
 * relay's manage tokens stay on the devices; the API holds none.
 */
function createNotificationRelay(
  options: r<RelayOptions>,
  request: r<FetchRequest>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
): NotificationRelay {
  const mint = createDeviceRevocationMinter(
    options.signingKey,
    clock,
    options.revocationTtlMs,
  );
  const mintDoorbell = createFeedDoorbellMinter(
    options.signingKey,
    clock,
    options.doorbellTtlMs,
  );
  const send = withFetchDeadline(request, {
    timeoutMs: options.requestTimeoutMs,
    code: "relay_timeout",
    event: "push.relay_timeout",
    logger,
  });
  return {
    async revokeDevice(userId, deviceId, signal) {
      const url = new URL(
        `/v2/devices/${encodeURIComponent(deviceId)}`,
        options.origin,
      );
      const response = await send(
        new Request(url, {
          method: "DELETE",
          headers: {
            authorization: `Bearer ${mint(userId, deviceId).capability}`,
          },
          signal,
        }),
      );
      const result = parseResponse(
        DeviceRegistrationsRevoked,
        await answer(response),
      );
      if (
        response.status !== 200 ||
        result instanceof type.errors ||
        result.kind !== "device_revoked"
      )
        throw new AppError("relay_revocation_refused", {});
      return result.registrations;
    },
    async ringUser(userId, signal) {
      const response = await send(
        new Request(new URL("/v2/doorbells", options.origin), {
          method: "POST",
          headers: {
            authorization: `Bearer ${mintDoorbell(userId).capability}`,
          },
          signal,
        }),
      );
      const result = parseResponse(DoorbellRung, await answer(response));
      if (
        response.status !== 200 ||
        result instanceof type.errors ||
        result.kind !== "rung"
      )
        throw new AppError("relay_doorbell_refused", {});
      return { devices: result.devices, failed: result.failed };
    },
  };
}

/** The relay the API tells about revoked devices and moved change feeds, when push capabilities are on. */
export function notificationRelay(
  env: r<Pick<Env, "PUSH_CAPABILITY_SIGNING_KEY" | "NOTIFICATION_RELAY_URL">>,
  request: r<FetchRequest>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
): NotificationRelay | undefined {
  if (
    env.PUSH_CAPABILITY_SIGNING_KEY === undefined ||
    env.NOTIFICATION_RELAY_URL === undefined
  )
    return undefined;
  return createNotificationRelay(
    {
      origin: env.NOTIFICATION_RELAY_URL,
      signingKey: env.PUSH_CAPABILITY_SIGNING_KEY,
      revocationTtlMs: PUSH_REVOCATION_TTL_MS,
      doorbellTtlMs: PUSH_DOORBELL_TTL_MS,
      requestTimeoutMs: RELAY_REQUEST_TIMEOUT_MS,
    },
    request,
    clock,
    logger,
  );
}
