import { createApp, type AppOptions } from "@server/api/app";
import { Env } from "@server/api/env";
import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { describe, expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";

function makeApp(
  options: r<
    Partial<Pick<AppOptions, "readinessChecks" | "readinessTimeoutMs">>
  > = {},
) {
  const lines: string[] = [];
  const env = Env.assert({
    ...AUTH_TEST_ENV,
    PORT: "0",
    PRIVATE_PORT: "0",
    MIN_APP_VERSION: "1.2.3",
    SHUTDOWN_GRACE_MS: "1000",
    BODY_LIMIT_BYTES: "32",
    CONTROL_DB_URL: "file:api-test.sqlite",
    TENANT_DB_FILE_ROOT: "./api-test-tenants",
  });
  const registry = createRegistry();
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  return {
    ...createApp({ env, logger, registry, readinessChecks: [], ...options }),
    lines,
    registry,
  };
}

describe("API application boundaries", () => {
  test("health is public and readiness and metrics stay private", async () => {
    const app = makeApp();
    const health = await app.public.request("/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ kind: "healthy" });
    expect((await app.public.request("/ready")).status).toBe(404);
    expect((await app.public.request("/metrics")).status).toBe(404);
    expect((await app.private.request("/health")).status).toBe(404);
    const ready = await app.private.request("/ready");
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ kind: "ready" });
    const metrics = await app.private.request("/metrics");
    expect(metrics.status).toBe(200);
    expect(metrics.headers.get("content-type")).toContain("version=0.0.4");
    expect(await metrics.text()).toContain(
      'http_requests_total{method="GET",route="/health",status="200"} 1',
    );
    expect(app.registry.render()).toContain("http_in_flight_requests 0");
  });

  test("preserves safe request ids and includes them in access logs", async () => {
    const app = makeApp();
    const requestId = "device/session:request_1.2-3";
    const response = await app.public.request("/health", {
      headers: { "x-request-id": requestId },
    });
    expect(response.headers.get("x-request-id")).toBe(requestId);
    expect(JSON.parse(app.lines[0]!)).toMatchObject({
      event: "http.request",
      requestId,
      method: "GET",
      route: "/health",
      status: 200,
    });
  });

  test.each(["", "private text", "x".repeat(129)])(
    "replaces unsafe request id %s",
    async (requestId) => {
      const app = makeApp();
      const response = await app.public.request("/health", {
        headers: { "x-request-id": requestId },
      });
      expect(response.headers.get("x-request-id")).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(app.lines.join("")).not.toContain("private text");
    },
  );

  test.each([
    undefined,
    "1.2.2",
    "1.1.99",
    "0.99.99",
    "01.2.3",
    "1.2",
    "1.2.3-beta",
  ])(
    "requires an upgrade for missing, old or invalid app version %s",
    async (version) => {
      const app = makeApp();
      app.public.get("/v2/probe", (context) =>
        context.json({ kind: "accepted" }),
      );
      const response = await app.public.request("/v2/probe", {
        headers: version === undefined ? {} : { [APP_VERSION_HEADER]: version },
      });
      expect(response.status).toBe(426);
      expect(await response.json()).toEqual({
        kind: "upgrade_required",
        minVersion: "1.2.3",
      });
    },
  );

  test.each(["1.2.3", "1.2.10", "1.10.0", "2.0.0"])(
    "accepts numeric app version %s",
    async (version) => {
      const app = makeApp();
      app.public.get("/v2/probe", (context) =>
        context.json({ kind: "accepted" }),
      );
      const response = await app.public.request("/v2/probe", {
        headers: { [APP_VERSION_HEADER]: version },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ kind: "accepted" });
    },
  );

  test("applies the body budget before the version check on both apps", async () => {
    const app = makeApp();
    for (const listener of [app.public, app.private]) {
      listener.post("/v2/probe", (context) => context.text("accepted"));
      const oversized = await listener.request("/v2/probe", {
        method: "POST",
        body: "x".repeat(33),
      });
      expect(oversized.status).toBe(413);
      expect(await oversized.json()).toEqual({ kind: "body_too_large" });
      const withinBudget = await listener.request("/v2/probe", {
        method: "POST",
        body: "x".repeat(32),
        headers: { [APP_VERSION_HEADER]: "1.2.3" },
      });
      expect(withinBudget.status).toBe(200);
    }
  });

  test("maps an unexpected exception once without logging private error or URL text", async () => {
    const app = makeApp();
    app.public.get("/v2/items/:id", () => {
      throw new TypeError("private exception", {
        cause: new Error("private cause"),
      });
    });
    const response = await app.public.request(
      "/v2/items/private-path?query=private-query",
      {
        headers: { [APP_VERSION_HEADER]: "1.2.3", "x-request-id": "request-1" },
      },
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      kind: "internal_error",
      requestId: "request-1",
    });
    const errors = app.lines.filter((line) =>
      line.includes('"event":"http.unhandled_error"'),
    );
    expect(errors).toHaveLength(1);
    expect(JSON.parse(errors[0]!)).toEqual({
      level: "error",
      service: "api",
      event: "http.unhandled_error",
      errorClass: "TypeError",
      requestId: "request-1",
    });
    expect(app.lines.join("")).not.toContain("private-");
    expect(app.lines.join("")).not.toContain("private exception");
    expect(app.lines.join("")).not.toContain("private cause");
    expect(app.registry.render()).not.toContain("private-");
    expect(
      app.lines.some((line) => line.includes('"route":"/v2/items/:id"')),
    ).toBe(true);
  });

  test("logs the endpoint that answered, not a later route that also matches", async () => {
    const app = makeApp();
    app.public.get("/v2/memories/search", (context) =>
      context.json({ kind: "memories" }),
    );
    app.public.get("/v2/memories/:memoryId", (context) =>
      context.json({ kind: "memory" }),
    );
    const routeOf = (index: number) =>
      (JSON.parse(app.lines[index]!) as { route: string }).route;
    const search = await app.public.request("/v2/memories/search?q=x", {
      headers: { [APP_VERSION_HEADER]: "1.2.3" },
    });
    expect(await search.json()).toEqual({ kind: "memories" });
    expect(routeOf(0)).toBe("/v2/memories/search");
    await app.public.request("/v2/memories/m-1", {
      headers: { [APP_VERSION_HEADER]: "1.2.3" },
    });
    expect(routeOf(1)).toBe("/v2/memories/:memoryId");
    // A refusal by middleware (426 here) names the endpoint the request was for.
    const old = await app.public.request("/v2/memories/search");
    expect(old.status).toBe(426);
    expect(routeOf(2)).toBe("/v2/memories/search");
    await app.public.request("/v2/nowhere", {
      headers: { [APP_VERSION_HEADER]: "1.2.3" },
    });
    expect(routeOf(3)).toBe("/v2/wildcard");
    expect(app.registry.render()).toContain(
      'http_requests_total{method="GET",route="/v2/memories/search",status="200"} 1',
    );
  });
});

describe("API readiness", () => {
  test("runs passing checks and reports only failing check names", async () => {
    const checks: string[] = [];
    const app = makeApp({
      readinessChecks: [
        {
          name: "control_db",
          run: async () => {
            checks.push("control_db");
          },
        },
        {
          name: "dependency",
          run: async () => {
            checks.push("dependency");
            throw new Error("private dependency error");
          },
        },
      ],
    });
    const response = await app.private.request("/ready");
    expect(checks).toEqual(["control_db", "dependency"]);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      kind: "not_ready",
      checks: ["dependency"],
    });
    expect(app.lines.join("")).not.toContain("private dependency error");
    const passing = makeApp({
      readinessChecks: [{ name: "control_db", run: async () => {} }],
    });
    expect((await passing.private.request("/ready")).status).toBe(200);
  });

  test("bounds noncooperative checks and observes a late rejection without content", async () => {
    const work = Promise.withResolvers<void>();
    const lateLog = Promise.withResolvers<void>();
    const lines: string[] = [];
    const env = Env.assert({
      ...AUTH_TEST_ENV,
      PORT: "0",
      PRIVATE_PORT: "0",
      MIN_APP_VERSION: "1.2.3",
      SHUTDOWN_GRACE_MS: "1000",
      CONTROL_DB_URL: "file:api-test.sqlite",
      TENANT_DB_FILE_ROOT: "./api-test-tenants",
    });
    const logger = createLogger({
      service: "api",
      strict: true,
      sink: (line: string) => {
        lines.push(line);
        if (line.includes('"event":"ready.check_late_error"'))
          lateLog.resolve();
      },
    });
    const app = createApp({
      env,
      logger,
      registry: createRegistry(),
      readinessTimeoutMs: 1,
      readinessChecks: [{ name: "noncooperative", run: () => work.promise }],
    });
    const response = await app.private.request("/ready");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      kind: "not_ready",
      checks: ["noncooperative"],
    });
    work.reject(new TypeError("private late error"));
    await lateLog.promise;
    expect(
      lines.filter((line) => line.includes('"event":"ready.check_late_error"')),
    ).toHaveLength(1);
    expect(lines.join("")).not.toContain("private late error");
  });
});
