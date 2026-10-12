import { runWithDeadline } from "@server/common/platform/deadline";
import { AppError, errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import type { StreamSocketEvents } from "./adapters/fly-replay";
import { streamSockets } from "./adapters/local-router";
import type { createApp } from "./app";
import type { Env } from "./env";

type Listener = { readonly port: number | undefined };
type Listening = {
  public: Listener;
  private: Listener;
  shutdown: () => Promise<void>;
};

export function startServers(
  app: r<ReturnType<typeof createApp>>,
  env: r<Env>,
): Listening {
  const logger = createLogger({ service: "api" });
  const publicServer = Bun.serve<StreamSocketEvents>({
    port: env.PORT,
    ...(env.PUBLIC_HOST === undefined ? {} : { hostname: env.PUBLIC_HOST }),
    fetch: (request, server) =>
      app.public.fetch(request, {
        upgrade: (upgraded, events) =>
          server.upgrade(upgraded, { data: events }),
      }),
    websocket: streamSockets,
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
      logger.error("api.startup_cleanup_failed", errorFields(closeError));
    });
    throw new AppError("startup_failed", { cause: error });
  }
  logger.info("api.listening", { port: publicServer.port, kind: "public" });
  logger.info("api.listening", { port: privateServer.port, kind: "private" });

  async function shutdown() {
    try {
      await runWithDeadline(
        () =>
          Promise.all([publicServer.stop(false), privateServer.stop(false)]),
        env.SHUTDOWN_GRACE_MS,
        {
          onLateError: (error: unknown) => {
            logger.error("api.shutdown_late_error", errorFields(error));
          },
        },
      );
    } catch (error) {
      if (error instanceof AppError && error.code === "deadline_exceeded") {
        try {
          await Promise.all([
            publicServer.stop(true),
            privateServer.stop(true),
          ]);
        } catch (closeError) {
          logger.error("api.shutdown_failed", errorFields(closeError));
          throw new AppError("shutdown_failed", { cause: closeError });
        }
        return;
      }
      logger.error("api.shutdown_failed", errorFields(error));
      throw new AppError("shutdown_failed", { cause: error });
    }
  }

  return { public: publicServer, private: privateServer, shutdown };
}
