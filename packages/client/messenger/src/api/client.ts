import {
  APP_VERSION_HEADER,
  UpgradeRequired,
} from "@common/contracts/http/app-version";
import { InternalError, Unauthenticated } from "@common/contracts/http/errors";
import { parseResponse } from "@common/contracts/parse-response";
import { ArkErrors, type Type } from "arktype";
import type { SessionCookies } from "../auth/session";
import { API_REQUEST_TIMEOUT_MS } from "../limits";
import { systemTimers, type Timers } from "../timers";

/** Better Auth trusts this origin for the app (expo plugin, P1-03). */
const APP_ORIGIN = "telephone-computer://";

type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** One API endpoint: requests are checked strictly, responses leniently. */
export interface ApiRoute<Req, Res extends Type> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly request: Type<Req> | null;
  readonly response: Res;
}

/**
 * A call's outcome. 401 and 426 are answered here, once for every route; any
 * other status below 500 is read with the route's response schema.
 */
export type ApiResult<T> =
  | { kind: "response"; status: number; body: T }
  | { kind: "unsupported"; status: number }
  | { kind: "unauthenticated" }
  | { kind: "upgrade_required"; minVersion: string };

/** What the app must react to: a session that ended, or an app too old. */
export type ApiEvent =
  { kind: "session_ended" } | { kind: "upgrade_required"; minVersion: string };

type ApiRequestInit = {
  method: HttpMethod;
  headers: Record<string, string>;
  body?: string;
  credentials: "omit";
  signal?: AbortSignal;
};
export type ApiFetch = (
  url: string,
  init: r<ApiRequestInit>,
) => Promise<Response>;

/**
 * An answer the app cannot use, or none within the request's budget
 * (`timeout`); expected outcomes are ApiResult kinds.
 */
export class ApiError extends Error {
  readonly code:
    "internal_error" | "invalid_response" | "invalid_request" | "timeout";
  readonly status: number | null;
  readonly requestId: string | null;
  /** How long a timed-out request waited; null for any other error. */
  readonly waitedMs: number | null;

  constructor(
    code: ApiError["code"],
    status: number | null,
    details: r<{
      cause?: unknown;
      requestId?: string;
      waitedMs?: number;
    }> = {},
  ) {
    super(`API ${code}${status === null ? "" : ` (${String(status)})`}`, {
      cause: details.cause,
    });
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.requestId = details.requestId ?? null;
    this.waitedMs = details.waitedMs ?? null;
  }
}

export type ApiClientOptions = {
  origin: string;
  appVersion: string;
  fetch: ApiFetch;
  cookies: SessionCookies;
  onEvent: (event: r<ApiEvent>) => void;
  /** The clock and timers a request's deadline runs on; the system's unless a test passes its own. */
  timers?: Timers;
  /** How long a request may take; API_REQUEST_TIMEOUT_MS unless a test passes its own. */
  timeoutMs?: number;
};

function isUnsupported(value: unknown): value is { kind: "unsupported" } {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "unsupported"
  );
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new ApiError("invalid_response", response.status, {
        cause: error,
      });
    throw error;
  }
}

function encodeBody<Req>(
  route: ApiRoute<Req, Type>,
  body: unknown,
): string | undefined {
  if (route.request === null) return undefined;
  const checked = route.request(body);
  if (checked instanceof ArkErrors)
    throw new ApiError("invalid_request", null, { cause: checked });
  return JSON.stringify(checked);
}

async function send(
  options: r<ApiClientOptions>,
  route: r<Pick<ApiRoute<unknown, Type>, "method" | "path">>,
  body: string | undefined,
  signal: AbortSignal | undefined,
): Promise<{ response: Response; sentSession: boolean }> {
  const cookie = await options.cookies.header();
  const headers: Record<string, string> = {
    [APP_VERSION_HEADER]: options.appVersion,
    "expo-origin": APP_ORIGIN,
    ...(cookie === "" ? {} : { Cookie: cookie }),
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
  };
  const response = await options.fetch(`${options.origin}${route.path}`, {
    method: route.method,
    headers,
    credentials: "omit",
    ...(body === undefined ? {} : { body }),
    ...(signal === undefined ? {} : { signal }),
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie !== null && setCookie !== "")
    await options.cookies.update(setCookie);
  return { response, sentSession: cookie !== "" };
}

// 401 and 426 are recognised by their bodies, so a library 401 (a wrong
// password on /api/auth) still reaches the route's schema.
async function sessionOutcome(
  options: r<ApiClientOptions>,
  status: number,
  payload: unknown,
  sentSession: boolean,
): Promise<ApiResult<never> | null> {
  if (
    status === 401 &&
    !(parseResponse(Unauthenticated, payload) instanceof ArkErrors)
  ) {
    await options.cookies.clear();
    if (sentSession) options.onEvent({ kind: "session_ended" });
    return { kind: "unauthenticated" };
  }
  const upgrade =
    status === 426 ? parseResponse(UpgradeRequired, payload) : null;
  if (
    upgrade === null ||
    upgrade instanceof ArkErrors ||
    isUnsupported(upgrade)
  )
    return null;
  options.onEvent({ kind: "upgrade_required", minVersion: upgrade.minVersion });
  return { kind: "upgrade_required", minVersion: upgrade.minVersion };
}

function routeOutcome<Res extends Type>(
  response: Res,
  status: number,
  payload: unknown,
): ApiResult<Res["infer"]> {
  if (status >= 500) {
    const failure = parseResponse(InternalError, payload);
    throw new ApiError(
      "internal_error",
      status,
      failure instanceof ArkErrors || isUnsupported(failure)
        ? { cause: failure }
        : { requestId: failure.requestId },
    );
  }
  const parsed = parseResponse(response, payload);
  if (parsed instanceof ArkErrors)
    throw new ApiError("invalid_response", status, { cause: parsed });
  if (isUnsupported(parsed)) return { kind: "unsupported", status };
  return { kind: "response", status, body: parsed as Res["infer"] };
}

/**
 * A signal that ends the request after `ms` or when the caller's `outer`
 * signal aborts, whichever is first. React Native's AbortSignal has neither
 * `timeout` nor `any`, so a timer aborts a controller (AP-13 names the
 * platform pieces; this is the same pair, where the runtime lacks them).
 */
function deadline(
  timers: r<Timers>,
  ms: number,
  outer: AbortSignal | undefined,
) {
  const controller = new AbortController();
  const started = timers.now();
  let waitedMs: number | null = null;
  const cancelTimer = timers.after(ms, () => {
    waitedMs = timers.now() - started;
    controller.abort();
  });
  const abortWithOuter = () => controller.abort();
  if (outer?.aborted === true) controller.abort();
  else outer?.addEventListener("abort", abortWithOuter);
  return {
    signal: controller.signal,
    /** How long the request waited if the budget ended it; null otherwise. */
    expired: () => waitedMs,
    clear: () => {
      cancelTimer();
      outer?.removeEventListener("abort", abortWithOuter);
    },
  };
}

/** The app's one client for the API (target §7, §8). */
export function createApiClient(options: r<ApiClientOptions>) {
  const timers = options.timers ?? systemTimers;
  const timeoutMs = options.timeoutMs ?? API_REQUEST_TIMEOUT_MS;
  return {
    async call<Req, Res extends Type>(
      route: ApiRoute<Req, Res>,
      body: unknown,
      signal?: AbortSignal,
    ): Promise<ApiResult<Res["infer"]>> {
      const encoded = encodeBody(route, body);
      const limit = deadline(timers, timeoutMs, signal);
      try {
        const { response, sentSession } = await send(
          options,
          route,
          encoded,
          limit.signal,
        );
        const payload = await readJson(response);
        const session = await sessionOutcome(
          options,
          response.status,
          payload,
          sentSession,
        );
        return (
          session ?? routeOutcome(route.response, response.status, payload)
        );
      } catch (error) {
        // A request that the budget ended is a reason, not a hang or an abort.
        const waitedMs = limit.expired();
        if (waitedMs === null) throw error;
        throw new ApiError("timeout", null, { cause: error, waitedMs });
      } finally {
        limit.clear();
      }
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
