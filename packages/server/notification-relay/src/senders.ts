import type { Clock } from "@server/common/platform/clock";
import type { FetchRequest } from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { createApnsSender, type ApnsOrigins } from "./adapters/apns";
import type { Http2Transport } from "./adapters/apns-http2";
import { createFcmSender } from "./adapters/fcm";
import type { RelayEnv } from "./env";
import {
  APNS_PAYLOAD_BYTES,
  APNS_TOKEN_REFRESH_MS,
  DOORBELL_TTL_SECONDS,
  FCM_ASSERTION_TTL_SECONDS,
  FCM_DATA_BYTES,
  FCM_TOKEN_RENEW_BEFORE_MS,
  PLATFORM_REQUEST_TIMEOUT_MS,
} from "./limits";
import type { Senders } from "./sender";

type SenderTransports = {
  apns: { transport: Http2Transport; origins: ApnsOrigins };
  fcm: { request: FetchRequest; base: string };
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
};

/** One sender per platform the environment configures; an unconfigured platform has none. */
export function createSenders(
  env: r<RelayEnv>,
  transports: r<SenderTransports>,
): Senders {
  const senders: Senders = {};
  if (
    env.APNS_TEAM_ID !== undefined &&
    env.APNS_KEY_ID !== undefined &&
    env.APNS_PRIVATE_KEY !== undefined &&
    env.APNS_TOPIC !== undefined
  )
    senders.apns = createApnsSender(
      {
        teamId: env.APNS_TEAM_ID,
        keyId: env.APNS_KEY_ID,
        privateKey: env.APNS_PRIVATE_KEY,
        topic: env.APNS_TOPIC,
      },
      transports.apns.transport,
      transports.apns.origins,
      transports.clock,
      {
        tokenRefreshMs: APNS_TOKEN_REFRESH_MS,
        payloadBytes: APNS_PAYLOAD_BYTES,
        requestTimeoutMs: PLATFORM_REQUEST_TIMEOUT_MS,
      },
    );
  if (env.FCM_SERVICE_ACCOUNT !== undefined)
    senders.fcm = createFcmSender(
      env.FCM_SERVICE_ACCOUNT,
      transports.fcm.request,
      transports.fcm.base,
      transports.clock,
      {
        dataBytes: FCM_DATA_BYTES,
        doorbellTtlSeconds: DOORBELL_TTL_SECONDS,
        assertionTtlSeconds: FCM_ASSERTION_TTL_SECONDS,
        renewBeforeMs: FCM_TOKEN_RENEW_BEFORE_MS,
        requestTimeoutMs: PLATFORM_REQUEST_TIMEOUT_MS,
      },
      transports.logger,
    );
  return senders;
}
