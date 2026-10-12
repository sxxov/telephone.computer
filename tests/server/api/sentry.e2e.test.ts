import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { createApp } from "@server/api/app";
import { Env } from "@server/api/env";
import { loadSentry, type SentryTransport } from "@server/api/sentry";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { close, createTransport, flush, isInitialized } from "@sentry/hono/bun";
import { type } from "arktype";
import { afterEach, describe, expect, test } from "bun:test";
import { AUTH_TEST_ENV } from "../../support/auth-harness-env";

const DSN = "https://0123456789abcdef@o1.ingest.sentry.example/42";
const FLUSH_MS = 2000;
const versioned = { [APP_VERSION_HEADER]: "1.2.3" };
const SentEvent = type({
  "transaction?": "string",
  "tags?": "Record<string, string>",
  "contexts?": "Record<string, object>",
  exception: {
    values: type({
      "type?": "string",
      "stacktrace?": { frames: "Record<string, unknown>[]" },
    })
      .and("Record<string, unknown>")
      .array(),
  },
}).and("Record<string, unknown>");
const EVENT_KEYS = [
  "event_id",
  "timestamp",
  "platform",
  "level",
  "release",
  "environment",
  "transaction",
  "tags",
  "contexts",
  "exception",
  "sdk",
];

function recorder() {
  const bodies: string[] = [];
  let created = 0;
  const transport: SentryTransport = (options) => {
    created += 1;
    return createTransport(options, async (request) => {
      bodies.push(
        typeof request.body === "string"
          ? request.body
          : new TextDecoder().decode(request.body),
      );
      return { statusCode: 200 };
    });
  };
  function events() {
    return bodies.flatMap((body) => {
      const lines = body
        .split("\n")
        .filter((line) => line !== "")
        .map((line): unknown => JSON.parse(line));
      const found: (typeof SentEvent.infer)[] = [];
      for (let index = 1; index + 1 < lines.length; index += 2) {
        if (type({ type: "'event'" }).allows(lines[index]))
          found.push(SentEvent.assert(lines[index + 1]));
      }
      return found;
    });
  }
  return { transport, bodies, events, created: () => created };
}

async function makeApp(
  sentry: r<{ dsn?: string; transport: SentryTransport }>,
) {
  const env = Env.assert({
    ...AUTH_TEST_ENV,
    PORT: "0",
    PRIVATE_PORT: "0",
    MIN_APP_VERSION: "1.2.3",
    SHUTDOWN_GRACE_MS: "1000",
    BODY_LIMIT_BYTES: "64",
    CONTROL_DB_URL: "file:api-test.sqlite",
    TENANT_DB_FILE_ROOT: "./api-test-tenants",
    ...(sentry.dsn === undefined ? {} : { SENTRY_DSN_API: sentry.dsn }),
  });
  const logged: string[] = [];
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      const record: unknown = JSON.parse(line);
      logged.push(type({ event: "string" }).assert(record).event);
    },
  });
  const reporter = await loadSentry(env, sentry.transport);
  const app = createApp({
    env,
    logger,
    registry: createRegistry(),
    readinessChecks: [],
    ...(reporter === undefined ? {} : { sentry: reporter }),
  });
  return { ...app, logged };
}

function expectScrubbed(event: r<typeof SentEvent.infer>) {
  expect(EVENT_KEYS).toEqual(expect.arrayContaining(Object.keys(event)));
  expect(Object.keys(event.contexts ?? {})).toEqual(["runtime"]);
  for (const exception of event.exception.values) {
    expect(["type", "stacktrace"]).toEqual(
      expect.arrayContaining(Object.keys(exception)),
    );
    for (const frame of exception.stacktrace?.frames ?? [])
      expect(["filename", "function", "lineno", "colno"]).toEqual(
        expect.arrayContaining(Object.keys(frame)),
      );
  }
}

afterEach(async () => {
  await close(FLUSH_MS);
});

describe("API error reporting", () => {
  test("a thrown error sends exactly one event carrying only the route and request id", async () => {
    const record = recorder();
    const app = await makeApp({ dsn: DSN, transport: record.transport });
    app.public.post("/v2/items/:id", async (context) => {
      await context.req.text();
      throw new TypeError("forbidden-message");
    });
    const response = await app.public.request(
      "/v2/items/forbidden-path?query=forbidden-query",
      {
        method: "POST",
        body: "forbidden-body",
        headers: {
          ...versioned,
          "x-request-id": "request-1",
          cookie: "session=forbidden-cookie",
          authorization: "Bearer forbidden-header",
          "user-agent": "forbidden-agent",
        },
      },
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      kind: "internal_error",
      requestId: "request-1",
    });
    expect(await flush(FLUSH_MS)).toBe(true);
    const events = record.events();
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.transaction).toBe("POST /v2/items/:id");
    expect(event?.tags).toEqual({ request_id: "request-1" });
    expect(event?.exception.values.map((value) => value.type)).toEqual([
      "TypeError",
    ]);
    expect(
      event?.exception.values[0]?.stacktrace?.frames.length,
    ).toBeGreaterThan(0);
    expectScrubbed(event!);
    expect(record.bodies.join("\n")).not.toContain("forbidden-");
    expect(
      app.logged.filter((event) => event === "api.error_reporting"),
    ).toHaveLength(1);
  });

  test("both listeners report each request under its own request id", async () => {
    const record = recorder();
    const app = await makeApp({ dsn: DSN, transport: record.transport });
    const gate = Promise.withResolvers<void>();
    // Distinct messages keep the SDK's consecutive-duplicate filter out of the way.
    app.public.get("/v2/slow/:id", async (context) => {
      await gate.promise;
      throw new RangeError(`forbidden-message-${context.req.param("id")}`);
    });
    app.private.get("/internal/fail", () => {
      throw new SyntaxError("forbidden-message");
    });
    const first = app.public.request("/v2/slow/a", {
      headers: { ...versioned, "x-request-id": "request-a" },
    });
    const second = app.public.request("/v2/slow/b", {
      headers: { ...versioned, "x-request-id": "request-b" },
    });
    const internal = await app.private.request("/internal/fail", {
      headers: { "x-request-id": "request-c" },
    });
    gate.resolve();
    const statuses = (await Promise.all([first, second])).map(
      (response) => response.status,
    );
    expect([...statuses, internal.status]).toEqual([500, 500, 500]);
    expect(await flush(FLUSH_MS)).toBe(true);
    const events = record.events();
    expect(
      events
        .map((event) => [
          event.tags?.request_id,
          event.transaction,
          event.exception.values[0]?.type,
        ])
        .sort(),
    ).toEqual([
      ["request-a", "GET /v2/slow/:id", "RangeError"],
      ["request-b", "GET /v2/slow/:id", "RangeError"],
      ["request-c", "GET /internal/fail", "SyntaxError"],
    ]);
    for (const event of events) expectScrubbed(event);
    expect(record.bodies.join("\n")).not.toContain("forbidden-");
  });

  test("expected kind results and 4xx responses send no event", async () => {
    const record = recorder();
    const app = await makeApp({ dsn: DSN, transport: record.transport });
    app.public.post("/v2/items", (context) =>
      context.json({ kind: "invalid_request" }, 400),
    );
    const responses = await Promise.all([
      app.public.request("/v2/items", { method: "POST", headers: versioned }),
      app.public.request("/v2/items", { method: "POST" }),
      app.public.request("/v2/items", {
        method: "POST",
        body: "x".repeat(65),
        headers: versioned,
      }),
      app.public.request("/v2/missing", { headers: versioned }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([
      400, 426, 413, 404,
    ]);
    expect(record.created()).toBe(1);
    expect(await flush(FLUSH_MS)).toBe(true);
    expect(record.events()).toEqual([]);
  });

  test.each([undefined, ""])(
    "with DSN %p nothing is initialised and no event is sent",
    async (dsn) => {
      const record = recorder();
      const app = await makeApp({
        ...(dsn === undefined ? {} : { dsn }),
        transport: record.transport,
      });
      app.public.get("/v2/fail", () => {
        throw new TypeError("forbidden-message");
      });
      const response = await app.public.request("/v2/fail", {
        headers: versioned,
      });
      expect(response.status).toBe(500);
      expect(isInitialized()).toBe(false);
      expect(app.logged).not.toContain("api.error_reporting");
      expect(record.created()).toBe(0);
      expect(record.bodies).toEqual([]);
    },
  );
});
