import {
  CommitJobResult,
  type CommitJob,
} from "@common/contracts/http/internal/commit";
import {
  ClaimJobResult,
  HeartbeatJobResult,
  LeaseResult,
  RedeemStreamTicketResult,
  type JobErrorCode,
} from "@common/contracts/http/internal/jobs";
import { parseResponse } from "@common/contracts/parse-response";
import { AppError, errorFields } from "@server/common/platform/errors";
import { withFetchDeadline } from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { retry } from "@server/common/platform/retry";
import { ArkErrors, type Type } from "arktype";

type Options = {
  baseUrl: string;
  jobId: string;
  capability: string;
  policy: {
    timeoutMs: number;
    retryAttempts: number;
    retryBaseMs: number;
    retryMaxMs: number;
  };
  logger: ReturnType<typeof createLogger>;
};
type Summary = { processedCount?: number; committedCount?: number };
type Progress = { processedCount?: number; committedCount?: number };

/** Answers that carry a result body; anything else is a failure of the call. */
const ANSWERED = new Set([200, 403, 409]);

function retryable(error: unknown): boolean {
  if (error instanceof AppError) return error.code === "api_unavailable";
  // A refused or reset connection never reached the API; a timeout might have.
  return !(error instanceof DOMException);
}

async function post(
  request: (input: Request) => Promise<Response>,
  url: URL,
  capability: string,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await request(
    new Request(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${capability}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal,
    }),
  );
  if (response.status >= 500 || response.status === 429)
    throw new AppError("api_unavailable", {});
  if (response.status === 401) throw new AppError("api_unauthorized", {});
  if (!ANSWERED.has(response.status)) throw new AppError("api_rejected", {});
  return response.json();
}

/**
 * The worker's only network client: job calls on the API's private listener,
 * authenticated by the job capability. Calls carry ids, counts and codes only,
 * never message content.
 */
export function createApiClient(options: r<Options>) {
  const request = withFetchDeadline((input: Request) => fetch(input), {
    timeoutMs: options.policy.timeoutMs,
    code: "api_timeout",
    event: "worker.api_timeout",
    logger: options.logger,
    fields: { jobId: options.jobId },
  });
  const base = new URL(
    `internal/v2/jobs/${encodeURIComponent(options.jobId)}/`,
    options.baseUrl.endsWith("/") ? options.baseUrl : `${options.baseUrl}/`,
  );

  const send = (path: string, body: unknown, signal: AbortSignal) =>
    post(request, new URL(path, base), options.capability, body, signal);

  async function call<S extends Type<{ kind: string }>>(
    path: string,
    body: unknown,
    schema: S,
    signal: AbortSignal,
  ): Promise<S["infer"]> {
    try {
      const data = await retry(() => send(path, body, signal), {
        attempts: options.policy.retryAttempts,
        baseMs: options.policy.retryBaseMs,
        maxMs: options.policy.retryMaxMs,
        isRetryable: retryable,
        signal,
      });
      const parsed = parseResponse(schema, data);
      if (parsed instanceof ArkErrors || parsed.kind === "unsupported")
        throw new AppError("api_invalid_response", {});
      return parsed;
    } catch (error) {
      options.logger.error("worker.api_failed", {
        jobId: options.jobId,
        route: path,
        ...errorFields(error),
      });
      throw error;
    }
  }

  return {
    claim: (signal: AbortSignal) => call("claim", {}, ClaimJobResult, signal),
    heartbeat: (leaseGeneration: number, signal: AbortSignal) =>
      call("heartbeat", { leaseGeneration }, HeartbeatJobResult, signal),
    checkpoint: (
      leaseGeneration: number,
      progress: r<Progress>,
      signal: AbortSignal,
    ) => call("checkpoint", { leaseGeneration, progress }, LeaseResult, signal),
    complete: (
      leaseGeneration: number,
      resultSummary: r<Summary>,
      signal: AbortSignal,
    ) =>
      call("complete", { leaseGeneration, resultSummary }, LeaseResult, signal),
    /** One window's results; a retry after a lost answer is safe, the receipt makes it a replay. */
    commit: (body: r<CommitJob>, signal: AbortSignal) =>
      call("commit", body, CommitJobResult, signal),
    fail: (
      leaseGeneration: number,
      failure: r<{ retryable: boolean; errorCode: JobErrorCode }>,
      signal: AbortSignal,
    ) => call("fail", { leaseGeneration, ...failure }, LeaseResult, signal),
    redeemStreamTicket: (ticket: string, signal: AbortSignal) =>
      call(
        "redeem-stream-ticket",
        { ticket },
        RedeemStreamTicketResult,
        signal,
      ),
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;
