import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { createMiddleware } from "hono/factory";
import { matchedRoutes } from "hono/route";
import type { ApiEnvironment } from "../app";
import { HTTP_DURATION_BUCKETS_SECONDS } from "../limits";

const methods = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "CONNECT",
  "TRACE",
]);
const routePattern = /^[A-Za-z0-9_.:\/-]{1,128}$/;

type AccessLogOptions = {
  logger: ReturnType<typeof createLogger>;
  registry: ReturnType<typeof createRegistry>;
};

export function accessLog(options: r<AccessLogOptions>) {
  const requests = options.registry.counter("http_requests_total", [
    "method",
    "route",
    "status",
  ]);
  const inFlight = options.registry.gauge("http_in_flight_requests");
  const duration = options.registry.histogram(
    "http_request_duration_seconds",
    HTTP_DURATION_BUCKETS_SECONDS,
    ["method", "route", "status"],
  );
  return createMiddleware<ApiEnvironment>(async (context, next) => {
    const started = performance.now();
    inFlight.inc();
    try {
      await next();
    } finally {
      inFlight.dec();
      const durationMs = performance.now() - started;
      const method = methods.has(context.req.method)
        ? context.req.method
        : "OTHER";
      // The endpoint that answered (the first from the handler that ran on, so
      // a refusal by middleware names the endpoint asked for), not the last
      // route that also matches: `/v2/memories/search` also matches
      // `/v2/memories/:memoryId`. With no endpoint, the last route matched.
      const routes = matchedRoutes(context);
      const matched =
        (
          routes
            .slice(context.req.routeIndex)
            .find((one) => one.method !== "ALL") ?? routes.at(-1)
        )?.path ?? "";
      const template = matched.replaceAll("*", "wildcard");
      const route =
        matched !== "*" && routePattern.exec(template)?.[0] === template
          ? template
          : "unmatched";
      const status = context.res.status;
      const labels = { method, route, status };
      requests.inc(1, labels);
      duration.observe(durationMs / 1000, labels);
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
