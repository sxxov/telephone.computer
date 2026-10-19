import { AppError } from "@server/common/platform/errors";
import {
  withFetchDeadline,
  type FetchRequest,
} from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { retry } from "@server/common/platform/retry";
import type { Env } from "../env";
import {
  EMAIL_REQUEST_TIMEOUT_MS,
  EMAIL_RETRY_ATTEMPTS,
  EMAIL_RETRY_BASE_MS,
  EMAIL_RETRY_MAX_MS,
} from "../limits";

/** One email: who it goes to, its subject, and its text and HTML parts. Never logged. */
export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

/** What sending came to: sent, or refused for good by the provider (a bad address, a domain not verified). */
type SendOutcome = { kind: "sent" } | { kind: "rejected"; status: number };

/**
 * The port the API sends email through (C137: invites by email). A provider is an adapter behind it, so another
 * can be swapped in; tests inject a fake. `idempotencyKey` names the message, so a retried send is sent once.
 */
export interface EmailSender {
  send(
    message: r<EmailMessage>,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<SendOutcome>;
}

type ResendConfig = {
  apiKey: string;
  from: string;
  replyTo: string | undefined;
};

/** How a send is retried: the limits' values, or short ones and a fake sleep in tests. */
type RetryTiming = {
  attempts: number;
  baseMs: number;
  maxMs: number;
  sleep?: (ms: number, signal: r<AbortSignal>) => Promise<void>;
};

const TIMING: RetryTiming = {
  attempts: EMAIL_RETRY_ATTEMPTS,
  baseMs: EMAIL_RETRY_BASE_MS,
  maxMs: EMAIL_RETRY_MAX_MS,
};

/** The provider answered with a status that may clear by itself (rate limit or server error). */
class TransientEmailError extends AppError {
  readonly retryAfterMs: number | undefined;

  constructor(retryAfterMs: number | undefined) {
    super("email_unavailable", {});
    this.name = "TransientEmailError";
    this.retryAfterMs = retryAfterMs;
  }
}

const RESEND_URL = "https://api.resend.com/emails";

/** A `Retry-After` header in seconds as milliseconds, capped at the retry ceiling; undefined when absent. */
function retryAfter(response: r<Response>): number | undefined {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, EMAIL_RETRY_MAX_MS)
    : undefined;
}

/**
 * Resend's HTTP API (`POST /emails` with a Bearer key), the first adapter, with no SDK: each request ends at its
 * deadline, a 429 or 5xx is retried with backoff (`platform/retry`, honouring `Retry-After`), and Resend's
 * `Idempotency-Key` header makes a retried request, or a job retried after a crash, send the message once.
 */
function createResendSender(
  config: r<ResendConfig>,
  request: r<FetchRequest>,
  logger: r<ReturnType<typeof createLogger>>,
  timing: r<RetryTiming> = TIMING,
): EmailSender {
  const post = withFetchDeadline(request, {
    timeoutMs: EMAIL_REQUEST_TIMEOUT_MS,
    code: "email_timeout",
    event: "email.timeout",
    logger,
  });
  const once = async (
    message: r<EmailMessage>,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<SendOutcome> => {
    const response = await post(
      new Request(RESEND_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({
          from: config.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
          ...(config.replyTo === undefined ? {} : { reply_to: config.replyTo }),
        }),
        signal,
      }),
    );
    if (response.ok) return { kind: "sent" };
    if (response.status === 429 || response.status >= 500)
      throw new TransientEmailError(retryAfter(response));
    return { kind: "rejected", status: response.status };
  };
  return {
    send: (message, idempotencyKey, signal) =>
      retry(() => once(message, idempotencyKey, signal), {
        attempts: timing.attempts,
        baseMs: timing.baseMs,
        maxMs: timing.maxMs,
        ...(timing.sleep === undefined ? {} : { sleep: timing.sleep }),
        isRetryable: (error) => error instanceof TransientEmailError,
        retryAfterMs: (error) =>
          error instanceof TransientEmailError ? error.retryAfterMs : undefined,
        signal,
      }),
  };
}

/**
 * The API's email sender from its settings: Resend when `EMAIL_API_KEY` and `EMAIL_FROM` are set, otherwise none,
 * which the caller logs once at boot. With none, invites still show in the invitee's app; only the email is off.
 */
export function emailSender(
  env: r<Pick<Env, "EMAIL_API_KEY" | "EMAIL_FROM" | "EMAIL_REPLY_TO">>,
  request: r<FetchRequest>,
  logger: r<ReturnType<typeof createLogger>>,
  timing: r<RetryTiming> = TIMING,
): EmailSender | undefined {
  if (env.EMAIL_API_KEY === undefined || env.EMAIL_FROM === undefined)
    return undefined;
  return createResendSender(
    {
      apiKey: env.EMAIL_API_KEY,
      from: env.EMAIL_FROM,
      replyTo: env.EMAIL_REPLY_TO,
    },
    request,
    logger,
    timing,
  );
}
