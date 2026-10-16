import type {
  DoorbellData,
  PushData,
  PushDestination,
} from "@common/contracts/http/push";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import type { FcmServiceAccount } from "../env";
import {
  jwtSegment,
  knownCode,
  retryAfterMs,
  type ForwardRequest,
  type PushSender,
  type SendOutcome,
} from "../sender";

export const FCM_API_URL = "https://fcm.googleapis.com/v1/";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

type FcmPolicy = {
  dataBytes: number;
  doorbellTtlSeconds: number;
  assertionTtlSeconds: number;
  renewBeforeMs: number;
  requestTimeoutMs: number;
};
type AccessToken = { value: string; expiresAt: number };

const TokenResponse = type({
  access_token: "string > 0",
  expires_in: "number.integer > 0",
});
const FcmFailure = type({
  error: {
    "status?": "string",
    "details?": type({
      "@type": "string",
      "errorCode?": "string",
      "reason?": "string",
    }).array(),
  },
});
// Errors that say the token reaches no installation of this app.
const INVALID_TOKEN: ReadonlySet<string> = new Set([
  "UNREGISTERED",
  "SENDER_ID_MISMATCH",
]);
// FCM's documented error codes and RPC statuses, the only values logged as codes.
const CODES: ReadonlySet<string> = new Set([
  ...INVALID_TOKEN,
  "UNSPECIFIED_ERROR",
  "INVALID_ARGUMENT",
  "QUOTA_EXCEEDED",
  "UNAVAILABLE",
  "INTERNAL",
  "THIRD_PARTY_AUTH_ERROR",
  "UNAUTHENTICATED",
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "RESOURCE_EXHAUSTED",
  // google.rpc.ErrorInfo reasons that explain a refusal of the project or its service account.
  "SERVICE_DISABLED",
  "IAM_PERMISSION_DENIED",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
  "CONSUMER_INVALID",
]);

/**
 * FCM's own error code when it gives one, else Google's ErrorInfo reason (a
 * disabled API, a missing IAM permission), else the RPC status.
 */
function failureCode(body: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const failure = FcmFailure(parsed);
  if (failure instanceof type.errors) return undefined;
  const details = failure.error.details ?? [];
  const fcm = details.find((entry) =>
    entry["@type"].endsWith("google.firebase.fcm.v1.FcmError"),
  );
  const info = details.find((entry) =>
    entry["@type"].endsWith("google.rpc.ErrorInfo"),
  );
  return fcm?.errorCode ?? info?.reason ?? failure.error.status;
}

function message(
  request: r<ForwardRequest>,
  data: r<PushData>,
  token: string,
): string {
  const lowPower = request.urgency === "low" || request.urgency === "very-low";
  return JSON.stringify({
    message: {
      token,
      data,
      android: {
        priority: lowPower ? "NORMAL" : "HIGH",
        ttl: `${request.ttlSeconds}s`,
        ...(request.topic === undefined ? {} : { collapse_key: request.topic }),
      },
    },
  });
}

/**
 * The feed doorbell (M4d): data with a type and nothing else. Normal priority
 * costs no foreground-service rights and lets Doze batch it; the collapse key
 * keeps one doorbell queued for a phone that is offline.
 */
function doorbell(token: string, ttlSeconds: number): string {
  const data: DoorbellData = { type: "feed" };
  return JSON.stringify({
    message: {
      token,
      data,
      android: {
        priority: "NORMAL",
        ttl: `${ttlSeconds}s`,
        collapse_key: "feed",
      },
    },
  });
}

/**
 * Sends a source push to an Android device as an FCM HTTP v1 data message,
 * which wakes the app's messaging service whatever the app's state. It
 * authenticates with the service account's OAuth assertion and keeps the
 * access token until shortly before it expires.
 */
class FcmSender implements PushSender {
  readonly #account: r<FcmServiceAccount>;
  readonly #request: FetchRequest;
  readonly #endpoint: string;
  readonly #clock: Clock;
  readonly #policy: r<FcmPolicy>;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #key: KeyObject;
  #cached: AccessToken | undefined;
  #pending: Promise<AccessToken> | undefined;

  constructor(
    account: r<FcmServiceAccount>,
    request: r<FetchRequest>,
    base: string,
    clock: Clock,
    policy: r<FcmPolicy>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#key = createPrivateKey(account.private_key);
    if (this.#key.asymmetricKeyType !== "rsa")
      throw new AppError("fcm_key_invalid", {});
    this.#account = account;
    this.#request = withFetchDeadline(request, {
      timeoutMs: policy.requestTimeoutMs,
      code: "fcm_timeout",
      event: "fcm.request_timeout",
      logger,
    });
    this.#endpoint = new URL(
      `projects/${encodeURIComponent(account.project_id)}/messages:send`,
      base,
    ).href;
    this.#clock = clock;
    this.#policy = policy;
    this.#logger = logger;
  }

  async send(forward: r<ForwardRequest>, signal: AbortSignal) {
    const destination = forward.destination;
    if (destination.platform !== "fcm")
      throw new AppError("fcm_destination_invalid", {});
    const wake =
      Buffer.byteLength(JSON.stringify(forward.data)) > this.#policy.dataBytes;
    return this.#post(
      message(forward, wake ? forward.wake : forward.data, destination.token),
      wake,
      signal,
    );
  }

  ring(destination: r<PushDestination>, signal: AbortSignal) {
    if (destination.platform !== "fcm")
      throw new AppError("fcm_destination_invalid", {});
    return this.#post(
      doorbell(destination.token, this.#policy.doorbellTtlSeconds),
      false,
      signal,
    );
  }

  async #post(
    body: string,
    wake: boolean,
    signal: AbortSignal,
  ): Promise<SendOutcome> {
    const authorization = `Bearer ${await this.#accessToken()}`;
    const response = await this.#request(
      new Request(this.#endpoint, {
        method: "POST",
        headers: { authorization, "content-type": "application/json" },
        body,
        redirect: "error",
        signal,
      }),
    );
    return this.#outcome(response, wake);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }

  /** One exchange at a time; concurrent sends share it. */
  async #accessToken(): Promise<string> {
    const cached = this.#cached;
    if (
      cached !== undefined &&
      this.#clock.now() < cached.expiresAt - this.#policy.renewBeforeMs
    )
      return cached.value;
    this.#pending ??= this.#exchange().finally(() => {
      this.#pending = undefined;
    });
    const token = await this.#pending;
    this.#cached = token;
    return token.value;
  }

  async #exchange(): Promise<AccessToken> {
    const now = this.#clock.now();
    const issuedAt = Math.floor(now / 1000);
    const unsigned = `${jwtSegment({ alg: "RS256", typ: "JWT" })}.${jwtSegment({
      iss: this.#account.client_email,
      scope: FCM_SCOPE,
      aud: this.#account.token_uri,
      iat: issuedAt,
      exp: issuedAt + this.#policy.assertionTtlSeconds,
    })}`;
    const signature = sign("sha256", Buffer.from(unsigned), this.#key);
    const response = await this.#request(
      new Request(this.#account.token_uri, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion: `${unsigned}.${signature.toString("base64url")}`,
        }).toString(),
        redirect: "error",
      }),
    );
    if (response.status !== 200) {
      this.#logger.error("fcm.auth_failed", { status: response.status });
      throw new AppError("fcm_auth_failed", {});
    }
    const token = TokenResponse.assert(await response.json());
    return {
      value: token.access_token,
      expiresAt: now + token.expires_in * 1000,
    };
  }

  async #outcome(response: r<Response>, wake: boolean): Promise<SendOutcome> {
    if (response.status === 200) return { kind: "sent", wake };
    const code = failureCode(await response.text());
    if (
      response.status === 404 ||
      (code !== undefined && INVALID_TOKEN.has(code))
    )
      return {
        kind: "destination_invalid",
        code: knownCode(code ?? "NOT_FOUND", CODES),
      };
    // A refused access token is exchanged again on the next send.
    if (response.status === 401) this.#cached = undefined;
    const retryAfter = retryAfterMs(
      response.headers.get("retry-after"),
      this.#clock.now(),
    );
    return {
      kind: "failed",
      code: knownCode(code, CODES),
      status: response.status,
      ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
    };
  }
}

export function createFcmSender(
  account: r<FcmServiceAccount>,
  request: r<FetchRequest>,
  /** FCM_API_URL, or a fake server's origin in tests. */
  base: string,
  clock: Clock,
  policy: r<FcmPolicy>,
  logger: r<ReturnType<typeof createLogger>>,
): PushSender {
  return new FcmSender(account, request, base, clock, policy, logger);
}
