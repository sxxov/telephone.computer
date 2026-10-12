import { createApp } from "@server/api/app";
import { Env } from "@server/api/env";
import { loadSentry } from "@server/api/sentry";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import {
  close,
  createTransport,
  getClient,
  isInitialized,
  type ErrorEvent,
} from "@sentry/hono/bun";
import { afterEach, describe, expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";

const DSN = "https://0123456789abcdef@o1.ingest.sentry.example/42";
const BASE_ENV = {
  ...AUTH_TEST_ENV,
  PORT: "0",
  PRIVATE_PORT: "0",
  MIN_APP_VERSION: "1.2.3",
  SHUTDOWN_GRACE_MS: "1000",
  CONTROL_DB_URL: "file:api-test.sqlite",
  TENANT_DB_FILE_ROOT: "./api-test-tenants",
  SENTRY_ENVIRONMENT: "test",
};

// Sentry state is process-global, so each test closes the client it started.
afterEach(async () => {
  await close();
});

// Initialises Sentry through the app factory and returns the client's options.
async function options() {
  const env = Env.assert({ ...BASE_ENV, SENTRY_DSN_API: DSN });
  const sentry = await loadSentry(env, (transportOptions) =>
    createTransport(transportOptions, async () => ({ statusCode: 200 })),
  );
  if (sentry === undefined) throw new Error("Sentry was not loaded");
  createApp({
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
  const built = getClient()?.getOptions();
  if (built === undefined) throw new Error("Sentry was not initialised");
  return built;
}

const forbiddenEvent: ErrorEvent = {
  type: undefined,
  event_id: "0123456789abcdef0123456789abcdef",
  timestamp: 1_791_800_000,
  platform: "node",
  level: "error",
  release: "release-1",
  environment: "test",
  transaction: "POST /v2/items/:id",
  message: "forbidden-message",
  logentry: { message: "forbidden-logentry", params: ["forbidden-param"] },
  logger: "forbidden-logger",
  server_name: "forbidden-host",
  dist: "forbidden-dist",
  request: {
    url: "https://api.example.test/v2/items/forbidden-path?q=forbidden-query",
    method: "POST",
    data: "forbidden-body",
    query_string: "q=forbidden-query",
    cookies: { session: "forbidden-cookie" },
    headers: { authorization: "Bearer forbidden-header" },
    env: { REMOTE_ADDR: "forbidden-address" },
  },
  user: {
    id: "forbidden-user",
    email: "forbidden@example.test",
    username: "forbidden-username",
    ip_address: "forbidden-ip",
  },
  extra: { payload: "forbidden-extra" },
  breadcrumbs: [
    { message: "forbidden-breadcrumb", data: { body: "forbidden-crumb" } },
  ],
  tags: { request_id: "request-1", chat: "forbidden-tag" },
  contexts: {
    runtime: { name: "bun", version: "1.4.2", detail: "forbidden-runtime" },
    os: { name: "forbidden-os" },
    response: { status_code: 500, headers: { "x-forbidden": "forbidden" } },
    trace: { trace_id: "forbidden-trace", span_id: "forbidden-span" },
    state: {
      state: { type: "forbidden-state", value: { body: "forbidden-value" } },
    },
  },
  modules: { "forbidden-module": "1.0.0" },
  fingerprint: ["forbidden-fingerprint"],
  debug_meta: {
    images: [
      { type: "sourcemap", code_file: "forbidden-file", debug_id: "forbidden" },
    ],
  },
  sdkProcessingMetadata: { normalizedRequest: { data: "forbidden-body" } },
  exception: {
    values: [
      {
        type: "TypeError",
        value: "forbidden-exception-message",
        module: "forbidden-exception-module",
        mechanism: {
          type: "auto.http.hono.context_error",
          handled: false,
          data: { detail: "forbidden-mechanism" },
        },
        stacktrace: {
          frames: [
            {
              filename: "/app/packages/server/api/src/routes/items.ts",
              function: "handler",
              lineno: 12,
              colno: 7,
              abs_path: "/forbidden/abs-path.ts",
              module: "forbidden-frame-module",
              context_line: "forbidden-context-line",
              pre_context: ["forbidden-pre-context"],
              post_context: ["forbidden-post-context"],
              vars: { body: "forbidden-variable" },
              in_app: true,
            },
          ],
        },
      },
    ],
  },
};

describe("API Sentry options", () => {
  test("keep only the type, frame positions, route, request id, release, environment and runtime", async () => {
    const scrubbed = await (await options()).beforeSend?.(forbiddenEvent, {});
    expect(scrubbed).toEqual({
      type: undefined,
      event_id: "0123456789abcdef0123456789abcdef",
      timestamp: 1_791_800_000,
      platform: "node",
      level: "error",
      release: "release-1",
      environment: "test",
      transaction: "POST /v2/items/:id",
      tags: { request_id: "request-1" },
      contexts: { runtime: { name: "bun", version: "1.4.2" } },
      exception: {
        values: [
          {
            type: "TypeError",
            stacktrace: {
              frames: [
                {
                  filename: "/app/packages/server/api/src/routes/items.ts",
                  function: "handler",
                  lineno: 12,
                  colno: 7,
                },
              ],
            },
          },
        ],
      },
    });
    expect(JSON.stringify(scrubbed)).not.toContain("forbidden");
  });

  test("an event without the allowed fields keeps none of the forbidden ones", async () => {
    const scrubbed = await (
      await options()
    ).beforeSend?.(
      {
        type: undefined,
        message: "forbidden-message",
        tags: { request_id: 7 },
        contexts: { runtime: { detail: "forbidden-runtime" } },
        exception: { values: [{ value: "forbidden-exception-message" }] },
      },
      {},
    );
    expect(scrubbed).toEqual({ type: undefined, exception: { values: [{}] } });
  });

  test("drop breadcrumbs and logs, keep tracing off and collect no request data", async () => {
    const built = await options();
    expect(built.beforeBreadcrumb?.({ message: "forbidden" })).toBeNull();
    expect(
      built.beforeSendLog?.({ level: "info", message: "forbidden" }),
    ).toBeNull();
    expect(built.tracesSampleRate).toBeUndefined();
    expect(built.tracesSampler).toBeUndefined();
    expect(built).not.toHaveProperty("sendDefaultPii");
    expect(built.tracePropagationTargets).toEqual([]);
    expect(built.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    });
    expect(built.environment).toBe("test");
  });

  test.each([undefined, ""])(
    "loads and initialises nothing without a DSN (%p)",
    async (dsn) => {
      const env = Env.assert({
        ...BASE_ENV,
        ...(dsn === undefined ? {} : { SENTRY_DSN_API: dsn }),
      });
      expect(await loadSentry(env, undefined)).toBeUndefined();
      expect(isInitialized()).toBe(false);
    },
  );
});
