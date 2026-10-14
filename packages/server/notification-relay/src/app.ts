import { InternalError } from "@common/contracts/http/errors";
import { runWithDeadline } from "@server/common/platform/deadline";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import { randomUUID } from "node:crypto";
import {
  HTTP_DURATION_BUCKETS_SECONDS,
  MAX_SOURCE_PUSH_BYTES,
  READINESS_TIMEOUT_MS,
  REGISTRATION_BODY_BYTES,
} from "./limits";

export type RelayEnvironment = { Variables: { requestId: string } };
type Logger = ReturnType<typeof createLogger>;
type Registry = ReturnType<typeof createRegistry>;
type AppOptions = {
  logger: Logger;
  registry: Registry;
  /** Pings the registration database for /ready. */
  ready: (signal: r<AbortSignal>) => Promise<void>;
};

const RequestId = InternalError.get("requestId");
const routePattern = /^[A-Za-z0-9_.:\/-]{1,128}$/;

function requestId() {
  return createMiddleware<RelayEnvironment>(async (context, next) => {
    const incoming = context.req.header("x-request-id");
    const id = RequestId.allows(incoming) ? incoming : randomUUID();
    context.set("requestId", id);
    context.header("x-request-id", id);
    await next();
  });
}

/** Logs each request by its route template, never its path: a push path holds the endpoint's secret. */
function accessLog(options: r<AppOptions>) {
  const duration = options.registry.histogram(
    "http_request_duration_seconds",
    HTTP_DURATION_BUCKETS_SECONDS,
    ["method", "route", "status"],
  );
  return createMiddleware<RelayEnvironment>(async (context, next) => {
    const started = performance.now();
    try {
      await next();
    } finally {
      const durationMs = performance.now() - started;
      const matched = routePath(context, -1);
      const route =
        matched !== "*" && routePattern.test(matched) ? matched : "unmatched";
      const method = ["GET", "POST", "PUT", "DELETE"].includes(
        context.req.method,
      )
        ? context.req.method
        : "OTHER";
      const status = context.res.status;
      duration.observe(durationMs / 1000, { method, route, status });
      options.logger.info("http.request", {
        requestId: context.get("requestId"),
        method,
        route,
        status,
        durationMs,
      });
    }
  });
}

function limit(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: (context) => context.json({ kind: "body_too_large" }, 413),
  });
}

/**
 * The relay's two listeners: public (registrations, source pushes, /health)
 * and private (/ready, /metrics).
 */
export function createRelayApp(options: r<AppOptions>) {
  const publicApp = new Hono<RelayEnvironment>();
  const privateApp = new Hono<RelayEnvironment>();
  const access = accessLog(options);
  for (const app of [publicApp, privateApp]) {
    app.use("*", requestId());
    app.use("*", access);
    app.onError((error, context) => {
      const id = context.get("requestId");
      options.logger.error("http.unhandled_error", {
        ...errorFields(error),
        requestId: id,
      });
      const response: InternalError = { kind: "internal_error", requestId: id };
      return context.json(response, 500);
    });
  }
  // Routes mount after these, so every request is bounded before its handler reads the body.
  publicApp.use("/push/*", limit(MAX_SOURCE_PUSH_BYTES));
  publicApp.use("/v2/*", limit(REGISTRATION_BODY_BYTES));
  publicApp.get("/health", (context) => context.json({ kind: "healthy" }));
  privateApp.get("/ready", async (context) => {
    try {
      await runWithDeadline(options.ready, READINESS_TIMEOUT_MS, {
        parent: context.req.raw.signal,
        onLateError: (error) =>
          options.logger.error("ready.check_late_error", errorFields(error)),
      });
    } catch (error) {
      options.logger.error("ready.check_failed", {
        ...errorFields(error),
        requestId: context.get("requestId"),
      });
      return context.json({ kind: "not_ready" }, 503);
    }
    return context.json({ kind: "ready" });
  });
  privateApp.get("/metrics", (context) =>
    context.text(options.registry.render(), 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    }),
  );
  return { public: publicApp, private: privateApp };
}
export type RelayApp = ReturnType<typeof createRelayApp>;
