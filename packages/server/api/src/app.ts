import type { InternalError } from "@common/contracts/http/errors";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { StreamUpgrade } from "./adapters/fly-replay";
import type { ActorContext, ActorUser } from "./auth/actor";
import type { Env } from "./env";
import { COMMIT_BODY_LIMIT_BYTES } from "./limits";
import { accessLog } from "./middleware/access-log";
import { appVersion } from "./middleware/app-version";
import { requestId } from "./middleware/request-id";
import { createHealthRoutes } from "./routes/health";
import type { SentryReporter } from "./sentry";

/** What a listener passes with each request; only the public listener upgrades sockets. */
export type ApiBindings = { upgrade?: StreamUpgrade };
export type ApiEnvironment = {
  Bindings: ApiBindings;
  Variables: {
    requestId: string;
    actor: r<ActorContext>;
    actorUser: r<ActorUser>;
  };
};

export type AppOptions = {
  env: r<Env>;
  logger: ReturnType<typeof createLogger>;
  registry: ReturnType<typeof createRegistry>;
  readinessChecks: readonly {
    name: string;
    run(signal: AbortSignal): Promise<void>;
  }[];
  readinessTimeoutMs?: number;
  sentry?: SentryReporter;
};

// A worker's commit carries a whole window's results; every other request keeps the standard bound.
const COMMIT_PATH = /^\/internal\/v2\/jobs\/[^/]+\/commit$/;

function bodyLimits(options: r<AppOptions>, listener: "public" | "private") {
  const limit = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (context) => context.json({ kind: "body_too_large" }, 413),
    });
  const standard = limit(options.env.BODY_LIMIT_BYTES);
  if (listener === "public") return standard;
  const commit = limit(
    Math.max(COMMIT_BODY_LIMIT_BYTES, options.env.BODY_LIMIT_BYTES),
  );
  return createMiddleware<ApiEnvironment>((context, next) =>
    COMMIT_PATH.test(context.req.path)
      ? commit(context, next)
      : standard(context, next),
  );
}

export function createApp(options: r<AppOptions>) {
  const publicApp = new Hono<ApiEnvironment>();
  const privateApp = new Hono<ApiEnvironment>();
  // One client and one capture middleware serve both listeners.
  const report = options.sentry?.middleware(publicApp);
  if (report !== undefined)
    options.logger.info("api.error_reporting", { kind: "sentry" });
  const access = accessLog(options);
  for (const [listener, app] of [
    ["public", publicApp],
    ["private", privateApp],
  ] as const) {
    if (report !== undefined) app.use(report);
    app.use("*", requestId());
    app.use("*", access);
    app.use("*", bodyLimits(options, listener));
    app.use("/v2/*", appVersion(options.env.MIN_APP_VERSION));
    app.onError((error, context) => {
      const requestId = context.get("requestId");
      options.logger.error("http.unhandled_error", {
        ...errorFields(error),
        requestId,
      });
      const response: InternalError = { kind: "internal_error", requestId };
      return context.json(response, 500);
    });
  }
  const health = createHealthRoutes(options);
  publicApp.route("/", health.public);
  privateApp.route("/", health.private);
  return { public: publicApp, private: privateApp };
}
