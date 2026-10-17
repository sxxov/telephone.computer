// Type-only: the SDK is imported by app/_layout.tsx, so tests can check these
// options without loading React Native.
import type {
  ErrorEvent,
  Exception,
  ReactNativeOptions,
  StackFrame,
} from "@sentry/react-native";

type Transport = NonNullable<ReactNativeOptions["transport"]>;

// Integrations that would capture the screen, its text or network detail. Any
// replay sample rate, even 0, adds MobileReplay, so it is removed by name.
const DROPPED_INTEGRATIONS = new Set([
  "MobileReplay",
  "Screenshot",
  "ViewHierarchy",
  "Breadcrumbs",
  "HttpClient",
  "Spotlight",
]);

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

// The exception's value is its message, which can quote on-screen text.
function scrubException(exception: r<Exception>): Exception {
  const frames = exception.stacktrace?.frames;
  return {
    ...field("type", exception.type),
    ...(frames === undefined
      ? {}
      : { stacktrace: { frames: frames.map(scrubFrame) } }),
  };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// What a stuck first-run wait reports (stuck.ts): a step and a reason code in
// plain lowercase words, and a duration. Anything else in the context, and any
// value that is not that shape, is dropped.
const STUCK_WORD = /^[a-z][a-z_]{0,47}$/u;

function scrubSetup(
  setup: r<Record<string, unknown>> | undefined,
): { setup: Record<string, string | number> } | Record<string, never> {
  const step = text(setup?.step);
  const code = text(setup?.code);
  const duration = setup?.duration_ms;
  if (
    step === undefined ||
    code === undefined ||
    !STUCK_WORD.test(step) ||
    !STUCK_WORD.test(code) ||
    typeof duration !== "number" ||
    !Number.isFinite(duration) ||
    duration < 0
  )
    return {};
  return { setup: { step, code, duration_ms: duration } };
}

function scrubContexts(event: r<ErrorEvent>): Pick<ErrorEvent, "contexts"> {
  const os = event.contexts?.os;
  const app = event.contexts?.app;
  const contexts = {
    ...scrubSetup(event.contexts?.setup),
    os: {
      ...field("name", text(os?.name)),
      ...field("version", text(os?.version)),
    },
    app: {
      ...field("app_version", text(app?.app_version)),
      ...field("app_build", text(app?.app_build)),
    },
  };
  return { contexts };
}

/**
 * Allowlist (C111): exception type and stack, release, environment, OS and
 * app version, and the step, reason code and duration of a `setup.stuck` error.
 * Everything else (messages, exception values, breadcrumbs, user,
 * request, tags, extra, other contexts, frame source and variables) is dropped,
 * and so are attachments.
 */
function scrubEvent(event: r<ErrorEvent>): ErrorEvent {
  const exceptions = event.exception?.values;
  return {
    type: undefined,
    ...field("event_id", event.event_id),
    ...field("timestamp", event.timestamp),
    ...field("platform", event.platform),
    ...field("level", event.level),
    ...field("release", event.release),
    ...field("dist", event.dist),
    ...field("environment", event.environment),
    ...scrubContexts(event),
    ...(exceptions === undefined
      ? {}
      : { exception: { values: exceptions.map(scrubException) } }),
  };
}

/**
 * Errors-only Sentry options, or undefined (no init) without a DSN. The
 * screen and its text are message content, so nothing that captures them is on.
 */
export function sentryOptions(
  dsn: string | undefined,
  environment: string,
  transport?: Transport,
): ReactNativeOptions | undefined {
  if (dsn === undefined || dsn === "") return undefined;
  return {
    dsn,
    environment,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableLogs: false,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    // No tracesSampleRate or profilesSampleRate: no tracing, no profiling.
    enableAutoPerformanceTracing: false,
    enableAppStartTracking: false,
    enableNativeFramesTracking: false,
    enableStallTracking: false,
    enableUserInteractionTracing: false,
    // Sessions name the device; failed-request capture records URLs.
    enableAutoSessionTracking: false,
    enableCaptureFailedRequests: false,
    // Touch and console breadcrumbs carry on-screen text. maxBreadcrumbs also
    // reaches the native SDK, whose crash reports skip beforeBreadcrumb.
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: (event, hint) => {
      // Attachments travel beside the event, so the scrub above misses them;
      // the SDK sends what is left in the hint's list.
      hint.attachments = [];
      return scrubEvent(event);
    },
    beforeSendTransaction: () => null,
    integrations: (defaults) =>
      defaults.filter(
        (integration) => !DROPPED_INTEGRATIONS.has(integration.name),
      ),
    ...(transport === undefined ? {} : { transport }),
  };
}
