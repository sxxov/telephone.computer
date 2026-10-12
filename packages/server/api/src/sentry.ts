// Type-only: the SDK itself is imported in loadSentry, so processes without a
// DSN never load its module graph.
import type {
  ErrorEvent,
  Exception,
  sentry,
  StackFrame,
} from "@sentry/hono/bun";
import type { Hono, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import type { ApiEnvironment } from "./app";
import type { Env } from "./env";

type SentryOptions = Parameters<typeof sentry>[1];
export type SentryTransport = NonNullable<SentryOptions["transport"]>;
export type SentryReporter = {
  // Initialises the SDK; call once and register the result on every listener.
  middleware(app: wr<Hono<ApiEnvironment>>): MiddlewareHandler<ApiEnvironment>;
  close(timeoutMs: number): Promise<void>;
};

const REQUEST_ID_TAG = "request_id";

function field<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function scrubFrame(frame: r<StackFrame>): StackFrame {
  return {
    ...field("filename", frame.filename),
    ...field("function", frame.function),
    ...field("lineno", frame.lineno),
    ...field("colno", frame.colno),
  };
}

function scrubException(exception: r<Exception>): Exception {
  const frames = exception.stacktrace?.frames;
  return {
    ...field("type", exception.type),
    ...(frames === undefined
      ? {}
      : { stacktrace: { frames: frames.map(scrubFrame) } }),
  };
}

function scrubContexts(event: r<ErrorEvent>): Pick<ErrorEvent, "contexts"> {
  const runtime = event.contexts?.runtime;
  const name = runtime?.name;
  const version = runtime?.version;
  if (typeof name !== "string" && typeof version !== "string") return {};
  return {
    contexts: {
      runtime: {
        ...field("name", typeof name === "string" ? name : undefined),
        ...field("version", typeof version === "string" ? version : undefined),
      },
    },
  };
}

// Allowlist: everything not copied here (messages, request, user, extra,
// breadcrumbs, other tags and contexts, frame source and variables) is dropped.
function scrubEvent(event: r<ErrorEvent>): ErrorEvent {
  const requestId = event.tags?.[REQUEST_ID_TAG];
  const exceptions = event.exception?.values;
  return {
    type: undefined,
    ...field("event_id", event.event_id),
    ...field("timestamp", event.timestamp),
    ...field("platform", event.platform),
    ...field("level", event.level),
    ...field("release", event.release),
    ...field("environment", event.environment),
    ...field("transaction", event.transaction),
    ...(typeof requestId === "string"
      ? { tags: { [REQUEST_ID_TAG]: requestId } }
      : {}),
    ...scrubContexts(event),
    ...(exceptions === undefined
      ? {}
      : { exception: { values: exceptions.map(scrubException) } }),
  };
}

function sentryOptions(
  env: r<Pick<Env, "SENTRY_DSN_API" | "SENTRY_ENVIRONMENT">>,
  transport: SentryTransport | undefined,
): SentryOptions | undefined {
  const dsn = env.SENTRY_DSN_API;
  if (dsn === undefined || dsn === "") return undefined;
  return {
    dsn,
    environment: env.SENTRY_ENVIRONMENT,
    // Errors only. Tracing stays off because no tracesSampleRate is set. This
    // SDK version has no enableLogs option: logs come only from explicit
    // Sentry.logger calls, and beforeSendLog drops any that appear.
    beforeSendLog: () => null,
    // Outgoing requests carry no sentry-trace or baggage headers.
    tracePropagationTargets: [],
    dataCollection: {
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
    },
    beforeBreadcrumb: () => null,
    beforeSend: (event) => scrubEvent(event),
    // The error mapper answers every thrown error with 500 internal_error;
    // expected outcomes are returned { kind } values and never throw.
    shouldHandleError: () => true,
    ...(transport === undefined ? {} : { transport }),
  };
}

// Returns undefined, without loading the SDK, when no DSN is configured.
export async function loadSentry(
  env: r<Pick<Env, "SENTRY_DSN_API" | "SENTRY_ENVIRONMENT">>,
  transport: SentryTransport | undefined,
): Promise<SentryReporter | undefined> {
  const options = sentryOptions(env, transport);
  if (options === undefined) return undefined;
  const sdk = await import("@sentry/hono/bun");
  return {
    middleware: (app) => {
      const report = sdk.sentry(app, options);
      // Each request gets its own scope, so its request id tag cannot leak into
      // another request's event; the tag is set once the request id middleware ran.
      return createMiddleware<ApiEnvironment>((context, next) =>
        sdk.withIsolationScope(async (scope) => {
          await report(context, async () => {
            await next();
            scope.setTag(REQUEST_ID_TAG, context.get("requestId"));
          });
        }),
      );
    },
    close: async (timeoutMs) => {
      await sdk.close(timeoutMs);
    },
  };
}
