import { runWithDeadline } from "@server/common/platform/deadline";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { RelayApp } from "./app";
import type { RelayEnv } from "./env";

type Listening = {
  publicPort: number;
  privatePort: number;
  shutdown: () => Promise<void>;
};

/** Binds the public and private listeners; shutdown lets in-flight requests finish within the grace period. */
export function startServers(
  app: r<RelayApp>,
  env: r<RelayEnv>,
  logger: r<ReturnType<typeof createLogger>>,
): Listening {
  const publicServer = Bun.serve({
    port: env.PORT,
    ...(env.PUBLIC_HOST === undefined ? {} : { hostname: env.PUBLIC_HOST }),
    fetch: (request) => app.public.fetch(request),
  });
  let privateServer: ReturnType<typeof Bun.serve>;
  try {
    privateServer = Bun.serve({
      port: env.PRIVATE_PORT,
      hostname: env.PRIVATE_HOST,
      fetch: (request) => app.private.fetch(request),
    });
  } catch (error) {
    void publicServer.stop(true).catch((closeError: unknown) => {
      logger.error("relay.startup_cleanup_failed", errorFields(closeError));
    });
    throw new AppError("startup_failed", { cause: error });
  }
  const publicPort = publicServer.port ?? 0;
  const privatePort = privateServer.port ?? 0;
  logger.info("relay.listening", { port: publicPort, kind: "public" });
  logger.info("relay.listening", { port: privatePort, kind: "private" });

  async function shutdown() {
    try {
      await runWithDeadline(
        () =>
          Promise.all([publicServer.stop(false), privateServer.stop(false)]),
        env.SHUTDOWN_GRACE_MS,
        {
          onLateError: (error: unknown) => {
            logger.error("relay.shutdown_late_error", errorFields(error));
          },
        },
      );
    } catch (error) {
      if (!(error instanceof AppError && error.code === "deadline_exceeded"))
        throw new AppError("shutdown_failed", { cause: error });
      await Promise.all([publicServer.stop(true), privateServer.stop(true)]);
    }
  }

  return { publicPort, privatePort, shutdown };
}
