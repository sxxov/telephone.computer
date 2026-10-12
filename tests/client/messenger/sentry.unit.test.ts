import { afterEach, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sentryOptions } from "../../../packages/client/messenger/src/sentry";

// The @sentry/core the app's SDK runs on, without loading React Native.
const sdkPackage = realpathSync(
  Bun.resolveSync(
    "@sentry/react-native/package.json",
    fileURLToPath(
      new URL(
        "../../../packages/client/messenger/src/sentry.ts",
        import.meta.url,
      ),
    ),
  ),
);

// The part of @sentry/core this test drives. The package is the SDK's own
// dependency, not the test's, so its types are not imported.
type TransportRequest = { body: string | Uint8Array };
type CoreClient = {
  captureException(error: unknown, hint: unknown, scope: unknown): string;
  flush(timeoutMs: number): Promise<boolean>;
  close(timeoutMs: number): Promise<boolean>;
};
type CoreScope = {
  setClient(client: CoreClient): void;
  setUser(user: r<Record<string, string>>): void;
  setTag(key: string, value: string): void;
  setExtra(key: string, value: unknown): void;
  setContext(key: string, context: r<Record<string, string>>): void;
  addBreadcrumb(breadcrumb: r<Record<string, string>>): void;
};
type SentryCore = {
  ServerRuntimeClient: new (options: unknown) => CoreClient;
  Scope: new () => CoreScope;
  createTransport(
    options: unknown,
    send: (request: r<TransportRequest>) => Promise<{ statusCode: number }>,
  ): unknown;
  createStackParser(...parsers: readonly unknown[]): unknown;
  nodeStackLineParser(): unknown;
};
const core = (await import(
  Bun.resolveSync("@sentry/core", dirname(sdkPackage))
)) as SentryCore;

const DSN = "https://0123456789abcdef@o1.ingest.sentry.example/42";
let client: CoreClient | undefined;

afterEach(async () => {
  await client?.close(1000);
  client = undefined;
});

function options() {
  const built = sentryOptions(DSN, "test");
  if (built === undefined) throw new Error("Sentry options missing");
  return built;
}

test("no DSN means no Sentry", () => {
  expect(sentryOptions(undefined, "test")).toBeUndefined();
  expect(sentryOptions("", "test")).toBeUndefined();
});

test("options collect errors only: no replay, screenshots, tracing, logs or breadcrumbs", () => {
  const built = options();
  expect(built).toMatchObject({
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableLogs: false,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    enableAutoSessionTracking: false,
    enableCaptureFailedRequests: false,
    maxBreadcrumbs: 0,
  });
  expect(built.tracesSampleRate).toBeUndefined();
  expect(built.profilesSampleRate).toBeUndefined();
  for (const category of ["touch", "console", "navigation", "xhr"])
    expect(
      built.beforeBreadcrumb?.({ category, message: "Hello from the chat" }),
    ).toBeNull();
  const integrations = built.integrations;
  if (typeof integrations !== "function") throw new Error("Expected a filter");
  const names = [
    "MobileReplay",
    "Screenshot",
    "ViewHierarchy",
    "Breadcrumbs",
    "HttpClient",
    "Spotlight",
    "ReactNativeErrorHandlers",
    "Release",
  ];
  expect(
    integrations(
      names.map(
        (name: string) =>
          ({ name }) as Parameters<typeof integrations>[0][number],
      ),
    ).map((integration: r<{ name: string }>) => integration.name),
  ).toEqual(["ReactNativeErrorHandlers", "Release"]);
});

test("an event reaches the transport with only exception type, stack, release, environment, OS and app version", async () => {
  const sent: string[] = [];
  const built = options();
  client = new core.ServerRuntimeClient({
    ...built,
    integrations: [],
    stackParser: core.createStackParser(core.nodeStackLineParser()),
    release: "computer.telephone.messenger@0.1.0+1",
    dist: "1",
    transport: (transportOptions: unknown) =>
      core.createTransport(
        transportOptions,
        async (request: r<TransportRequest>) => {
          sent.push(
            typeof request.body === "string"
              ? request.body
              : new TextDecoder().decode(request.body as Uint8Array),
          );
          return { statusCode: 200 };
        },
      ),
  } as ConstructorParameters<typeof core.ServerRuntimeClient>[0]);
  const scope = new core.Scope();
  scope.setClient(client);
  scope.setUser({ id: "user-secret", email: "person@example.test" });
  scope.setTag("chat", "chat-secret");
  scope.setExtra("draft", "draft-secret");
  scope.setContext("os", {
    name: "iOS",
    version: "26.5",
    kernel: "secret-kernel",
  });
  scope.setContext("app", {
    app_version: "0.1.0",
    app_build: "1",
    app_name: "secret-app",
  });
  scope.setContext("device", { model: "secret-model" });
  scope.addBreadcrumb({ category: "touch", message: "Tapped: see you at 8" });
  const error = new TypeError("Message text: see you at 8");
  error.stack =
    "TypeError: Message text: see you at 8\n    at render (app:///index.bundle:10:20)";
  client.captureException(error, { originalException: error }, scope);
  await client.flush(1000);
  expect(sent).toHaveLength(1);
  const envelope = (sent[0] ?? "").split("\n");
  const event = JSON.parse(envelope[2] ?? "{}") as Record<string, unknown>;
  const allowed = new Set([
    "contexts",
    "dist",
    "environment",
    "event_id",
    "exception",
    "level",
    "platform",
    "release",
    "timestamp",
  ]);
  expect(Object.keys(event).filter((key: string) => !allowed.has(key))).toEqual(
    [],
  );
  expect(event.contexts).toEqual({
    os: { name: "iOS", version: "26.5" },
    app: { app_version: "0.1.0", app_build: "1" },
  });
  expect(event.environment).toBe("test");
  expect(event.release).toBe("computer.telephone.messenger@0.1.0+1");
  const exception = event.exception as { values: Record<string, unknown>[] };
  expect(exception.values).toHaveLength(1);
  expect(exception.values[0]?.type).toBe("TypeError");
  expect(exception.values[0]?.value).toBeUndefined();
  expect(exception.values[0]?.stacktrace).toEqual({
    frames: [
      {
        filename: "app:///index.bundle",
        function: "render",
        lineno: 10,
        colno: 20,
      },
    ],
  });
  for (const secret of ["secret", "see you at 8", "person@example.test"])
    expect(sent[0]).not.toContain(secret);
});
