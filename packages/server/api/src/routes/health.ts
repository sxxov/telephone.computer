import { runWithDeadline } from "@server/common/platform/deadline";
import { errorFields } from "@server/common/platform/errors";
import { Hono } from "hono";
import type { ApiEnvironment, AppOptions } from "../app";
import { READINESS_TIMEOUT_MS } from "../limits";

export function createHealthRoutes(options: r<AppOptions>) {
  const publicRoutes = new Hono<ApiEnvironment>();
  const privateRoutes = new Hono<ApiEnvironment>();
  publicRoutes.get("/health", (context) => context.json({ kind: "healthy" }));
  privateRoutes.get("/ready", async (context) => {
    const results = await Promise.all(
      options.readinessChecks.map(async (check) => {
        try {
          await runWithDeadline(
            check.run,
            options.readinessTimeoutMs ?? READINESS_TIMEOUT_MS,
            {
              parent: context.req.raw.signal,
              onLateError: (error) =>
                options.logger.error("ready.check_late_error", {
                  ...errorFields(error),
                  requestId: context.get("requestId"),
                  task: check.name,
                }),
            },
          );
          return undefined;
        } catch (error) {
          options.logger.error("ready.check_failed", {
            ...errorFields(error),
            requestId: context.get("requestId"),
            task: check.name,
          });
          return check.name;
        }
      }),
    );
    const checks = results.filter((name) => name !== undefined);
    return checks.length === 0
      ? context.json({ kind: "ready" })
      : context.json({ kind: "not_ready", checks }, 503);
  });
  privateRoutes.get("/metrics", (context) =>
    context.text(options.registry.render(), 200, {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
    }),
  );
  return { public: publicRoutes, private: privateRoutes };
}
