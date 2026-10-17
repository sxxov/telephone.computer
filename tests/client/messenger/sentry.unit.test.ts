import { afterEach, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sentryOptions } from "../../../packages/client/messenger/src/sentry";
import {
  SetupStuckError,
  stuckContext,
} from "../../../packages/client/messenger/src/stuck";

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
  captureMessage(
    message: string,
    level: string,
    hint: unknown,
    scope: unknown,
  ): string;
  captureEvent(event: unknown, hint: unknown, scope: unknown): string;
  flush(timeoutMs: number): Promise<boolean>;
  close(timeoutMs: number): Promise<boolean>;
};
type CoreScope = {
  setClient(client: CoreClient): void;
  setUser(user: r<Record<string, string>>): void;
  setTag(key: string, value: string): void;
  setExtra(key: string, value: unknown): void;
  setContext(key: string, context: r<Record<string, string | number>>): void;
  addBreadcrumb(breadcrumb: r<Record<string, string>>): void;
  setTransactionName(name: string): void;
  setFingerprint(fingerprint: readonly string[]): void;
  addAttachment(attachment: r<{ filename: string; data: string }>): void;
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
  linkedErrorsIntegration(): unknown;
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

// Message text a user could see on screen: none of it may leave the phone.
const MESSAGE_TEXT = "see you at 8 明天见";

/** Every envelope the scrubbed client sends while `capture` runs, raw. */
async function envelopesSent(
  capture: (client: CoreClient, scope: CoreScope) => void,
): Promise<string[]> {
  const sent: string[] = [];
  client = new core.ServerRuntimeClient({
    ...options(),
    // The SDK's default integration that adds an error's causes as exceptions.
    integrations: [core.linkedErrorsIntegration()],
    stackParser: core.createStackParser(core.nodeStackLineParser()),
    release: "computer.telephone.messenger@0.1.0+1",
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
  capture(client, scope);
  await client.flush(1000);
  return sent;
}

test("log scrub: no message text reaches Sentry, however it is captured", async () => {
  const sent = await envelopesSent((sentry: CoreClient, scope: CoreScope) => {
    scope.setUser({ id: MESSAGE_TEXT, segment: MESSAGE_TEXT });
    scope.setTag("draft", MESSAGE_TEXT);
    scope.setExtra("draft", MESSAGE_TEXT);
    scope.setContext("device", { name: MESSAGE_TEXT });
    scope.setTransactionName(MESSAGE_TEXT);
    scope.setFingerprint([MESSAGE_TEXT]);
    scope.addBreadcrumb({ category: "console", message: MESSAGE_TEXT });
    scope.addAttachment({ filename: "draft.txt", data: MESSAGE_TEXT });
    // An error whose message and cause quote the text.
    const error = new Error(`Could not send "${MESSAGE_TEXT}"`, {
      cause: new TypeError(MESSAGE_TEXT),
    });
    sentry.captureException(error, { originalException: error }, scope);
    // A rejected promise whose reason is the text, or an object holding it.
    sentry.captureException(MESSAGE_TEXT, {}, scope);
    sentry.captureException({ text: MESSAGE_TEXT }, {}, scope);
    sentry.captureMessage(MESSAGE_TEXT, "error", {}, scope);
    // A native-shaped event carrying the text in every free-text field.
    sentry.captureEvent(
      {
        message: MESSAGE_TEXT,
        logentry: { message: MESSAGE_TEXT },
        request: { url: `https://api.example.test/?q=${MESSAGE_TEXT}` },
        threads: { values: [{ name: MESSAGE_TEXT }] },
        exception: {
          values: [
            {
              type: "Error",
              value: MESSAGE_TEXT,
              mechanism: { type: "generic", data: { text: MESSAGE_TEXT } },
              stacktrace: {
                frames: [
                  {
                    filename: "app:///index.bundle",
                    function: "render",
                    context_line: MESSAGE_TEXT,
                    pre_context: [MESSAGE_TEXT],
                    post_context: [MESSAGE_TEXT],
                    vars: { text: MESSAGE_TEXT },
                  },
                ],
              },
            },
          ],
        },
      },
      {},
      scope,
    );
  });
  // Each capture reaches the transport, so the scrub is what removed the text.
  expect(sent).toHaveLength(5);
  for (const envelope of sent) {
    expect(envelope).toContain('{"type":"event"}');
    for (const fragment of [MESSAGE_TEXT, "see you at 8", "明天见"])
      expect(envelope).not.toContain(fragment);
  }
});

function eventOf(envelope: string | undefined): Record<string, unknown> {
  return JSON.parse((envelope ?? "").split("\n")[2] ?? "{}") as Record<
    string,
    unknown
  >;
}

test("a setup.stuck error keeps its step, reason code and duration, and nothing else of its context", async () => {
  const stuck = new SetupStuckError();
  const sent = await envelopesSent((sentry: CoreClient, scope: CoreScope) => {
    scope.setContext(
      "setup",
      stuckContext({
        step: "whatsapp_link",
        code: "code_expired",
        durationMs: 180_000,
      }),
    );
    sentry.captureException(stuck, { originalException: stuck }, scope);
  });
  expect(sent).toHaveLength(1);
  const event = eventOf(sent[0]);
  expect(event.contexts).toMatchObject({
    setup: {
      step: "whatsapp_link",
      code: "code_expired",
      duration_ms: 180_000,
    },
  });
  const exception = event.exception as { values: Record<string, unknown>[] };
  expect(exception.values[0]?.type).toBe("setup.stuck");
  expect(exception.values[0]?.value).toBeUndefined();
});

test("a setup context that is not a step, a code and a duration is dropped, with any field beside them", async () => {
  const bad: readonly Record<string, unknown>[] = [
    {
      step: "chats_read",
      code: "no_answer",
      duration_ms: 1,
      text: MESSAGE_TEXT,
    },
    { step: MESSAGE_TEXT, code: "no_answer", duration_ms: 1 },
    { step: "chats_read", code: "Sign in as aisha", duration_ms: 1 },
    { step: "chats_read", code: "no_answer", duration_ms: "20000" },
    { step: "chats_read", code: "no_answer", duration_ms: -1 },
    { step: "chats_read", code: "no_answer" },
  ];
  const sent = await envelopesSent((sentry: CoreClient, scope: CoreScope) => {
    for (const setup of bad) {
      scope.setContext("setup", setup as Record<string, string>);
      sentry.captureException(new SetupStuckError(), {}, scope);
    }
  });
  expect(sent).toHaveLength(bad.length);
  for (const [index, envelope] of sent.entries()) {
    const contexts = eventOf(envelope).contexts as Record<string, unknown>;
    // Only the first has a valid step, code and duration; the extra text field is gone from it too.
    expect(contexts.setup).toEqual(
      index === 0
        ? { step: "chats_read", code: "no_answer", duration_ms: 1 }
        : undefined,
    );
    expect(envelope).not.toContain(MESSAGE_TEXT);
    expect(envelope).not.toContain("aisha");
  }
});
