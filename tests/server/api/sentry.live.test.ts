import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { createApp } from "@server/api/app";
import { Env } from "@server/api/env";
import { loadSentry, type SentryTransport } from "@server/api/sentry";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { makeFetchTransport } from "@sentry/hono/bun";
import { expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";
import { describeLive } from "../../support/live";

const FLUSH_MS = 10_000;

describeLive("Sentry API project", ["SENTRY_DSN_API"], () => {
  test("accepts one content-free error event", async () => {
    const eventStatuses: (number | undefined)[] = [];
    // Wraps the SDK's own transport to observe the ingestion status code.
    const transport: SentryTransport = (options) => {
      const sender = makeFetchTransport(options);
      return {
        send: async (envelope) => {
          const response = await sender.send(envelope);
          if ("event_id" in envelope[0])
            eventStatuses.push(response.statusCode);
          return response;
        },
        flush: (timeout) => sender.flush(timeout),
      };
    };
    const env = Env.assert({
      ...AUTH_TEST_ENV,
      PORT: "0",
      PRIVATE_PORT: "0",
      MIN_APP_VERSION: "1.0.0",
      SHUTDOWN_GRACE_MS: "1000",
      CONTROL_DB_URL: "file:api-live-test.sqlite",
      TENANT_DB_FILE_ROOT: "./api-live-test-tenants",
      SENTRY_DSN_API: process.env.SENTRY_DSN_API,
      SENTRY_ENVIRONMENT: "live-test",
    });
    const sentry = await loadSentry(env, transport);
    if (sentry === undefined) throw new Error("SENTRY_DSN_API is not set");
    const app = createApp({
      env,
      logger: createLogger({
        service: "api",
        strict: true,
        sink: () => undefined,
      }),
      registry: createRegistry(),
      readinessChecks: [],
      sentry,
    });
    app.public.get("/v2/sentry-check", () => {
      throw new Error("sentry check");
    });
    try {
      const response = await app.public.request("/v2/sentry-check", {
        headers: { [APP_VERSION_HEADER]: "1.0.0", "x-request-id": "live-1" },
      });
      expect(response.status).toBe(500);
    } finally {
      await sentry.close(FLUSH_MS);
    }
    expect(eventStatuses).toEqual([200]);
  });
});
