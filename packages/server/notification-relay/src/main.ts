import { systemClock } from "@server/common/platform/clock";
import { loadEnv } from "@server/common/platform/env";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { APNS_ORIGINS } from "./adapters/apns";
import { createHttp2Transport } from "./adapters/apns-http2";
import { FCM_API_URL } from "./adapters/fcm";
import { Env } from "./env";
import { PLATFORM_RESPONSE_BYTES } from "./limits";
import { startRelay } from "./runtime";
import { createSenders } from "./senders";

const logger = createLogger({ service: "notification-relay" });

try {
  const env = loadEnv(Env);
  const senders = createSenders(env, {
    apns: {
      transport: createHttp2Transport(logger, PLATFORM_RESPONSE_BYTES),
      origins: APNS_ORIGINS,
    },
    fcm: { request: fetch, base: FCM_API_URL },
    clock: systemClock,
    logger,
  });
  const relay = await startRelay(env, {
    logger,
    clock: systemClock,
    request: fetch,
    senders,
  });
  process.once("SIGTERM", () => {
    void relay.shutdown().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error("relay.shutdown_failed", errorFields(error));
        process.exit(1);
      },
    );
  });
} catch (error) {
  logger.error("relay.startup_failed", errorFields(error));
  process.exitCode = 1;
}
