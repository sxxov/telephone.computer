import {
  CommitJobResult,
  type CommitJob,
} from "@common/contracts/http/internal/commit";
import { GroupSearchResult } from "@common/contracts/http/internal/group-search";
import type { CompleteSuggestion } from "@common/contracts/http/internal/suggestion";
import {
  ClaimJobResult,
  HeartbeatJobResult,
  LeaseResult,
  RedeemStreamTicketResult,
  type FailJob,
  type HistoryProgress,
  type TaskUsage,
} from "@common/contracts/http/internal/jobs";
import {
  MemoryContextResult,
  type MemoryContextRequest,
} from "@common/contracts/http/internal/memory-context";
import {
  JobSourceStatusResult,
  type JobSourceStatusRequest,
} from "@common/contracts/http/internal/source-status";
import type { RejectedMemories } from "@common/contracts/memory";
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
type Summary = {
  processedCount?: number;
  committedCount?: number;
  mediaSkipped?: number;
  textTruncated?: number;
  rejected?: RejectedMemories;
};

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

/** One job call: retried while the API is unreachable, its answer read with the route's schema. */
function caller(
  options: r<Options>,
  send: (path: string, body: unknown, signal: AbortSignal) => Promise<unknown>,
) {
  return async function call<S extends Type<{ kind: string }>>(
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
  };
}

/**
 * Which of the window's source message revisions the owner's tenant already
 * holds (M3b), each answered in order. Ids only, never text; a read, so a
 * retry is safe.
 */
function sourceStatusCall(call: ReturnType<typeof caller>) {
  return (
    leaseGeneration: number,
    messages: r<JobSourceStatusRequest["messages"]>,
    signal: AbortSignal,
  ) =>
    call(
      "source-status",
      { leaseGeneration, messages },
      JobSourceStatusResult,
      signal,
    );
}

/** This job's calls on the API's private listener, each under the call deadline. */
function jobCaller(options: r<Options>) {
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
  return caller(options, (path, body, signal) =>
    post(request, new URL(path, base), options.capability, body, signal),
  );
}

/**
 * The worker's only network client: job calls on the API's private listener,
 * authenticated by the job capability. Calls carry ids, counts, codes and
 * vectors only, never message content.
 */
export function createApiClient(options: r<Options>) {
  const call = jobCaller(options);
  return {
    claim: (signal: AbortSignal) => call("claim", {}, ClaimJobResult, signal),
    heartbeat: (leaseGeneration: number, signal: AbortSignal) =>
      call("heartbeat", { leaseGeneration }, HeartbeatJobResult, signal),
    /** A history job's checkpoint past a window; `unavailableWindow` (omitted when undefined) if the device lacked it. */
    checkpoint: (
      leaseGeneration: number,
      progress: r<HistoryProgress>,
      signal: AbortSignal,
      unavailableWindow?: number,
    ) =>
      call(
        "checkpoint",
        { leaseGeneration, progress, unavailableWindow },
        LeaseResult,
        signal,
      ),
    /** Requeues a history job from its checkpoint. */
    yield: (leaseGeneration: number, signal: AbortSignal) =>
      call("yield", { leaseGeneration }, LeaseResult, signal),
    /** Ends a job with nothing to commit; a refine sends the attempt's usage, recorded in the same batch. */
    complete: (
      leaseGeneration: number,
      resultSummary: r<Summary>,
      signal: AbortSignal,
      usage: readonly r<typeof TaskUsage.infer>[] = [],
    ) =>
      call(
        "complete",
        {
          leaseGeneration,
          resultSummary,
          ...(usage.length === 0 ? {} : { usage }),
        },
        LeaseResult,
        signal,
      ),
    /** One window's results; a retry after a lost answer is safe, the receipt makes it a replay. */
    commit: (body: r<CommitJob>, signal: AbortSignal) =>
      call("commit", body, CommitJobResult, signal),
    /** Fails the job with the attempt's usage so far; a retry after a lost answer finds the lease gone. */
    fail: (
      leaseGeneration: number,
      failure: r<Omit<FailJob, "leaseGeneration">>,
      signal: AbortSignal,
    ) => call("fail", { leaseGeneration, ...failure }, LeaseResult, signal),
    /**
     * The job chat's active memories nearest the window's embedding (target
     * §4.1 step 6). The request carries the vector only, never text; a read,
     * so a retry is safe.
     */
    memoryContext: (
      leaseGeneration: number,
      vector: r<MemoryContextRequest["vector"]>,
      signal: AbortSignal,
    ) =>
      call(
        "memory-context",
        { leaseGeneration, vector },
        MemoryContextResult,
        signal,
      ),
    sourceStatus: sourceStatusCall(call),
    /**
     * The suggestion context of the job's funding group for the embedding:
     * the memories nearest it across its members' assigned chats and the
     * job's own chat, quoted for the prompt within the context byte budget,
     * with coverage and the access epoch they were authorized under (target
     * §4.2, P3-05). The request carries the vector only; a read, so a retry
     * is safe, and `access_changed` asks for another.
     */
    groupSearch: (
      leaseGeneration: number,
      vector: r<MemoryContextRequest["vector"]>,
      signal: AbortSignal,
    ) =>
      call(
        "group-search",
        { leaseGeneration, vector },
        GroupSearchResult,
        signal,
      ),
    /**
     * A `suggest` job's options for its target, with the attempt's usage; the
     * API caches them and completes the job in one batch. A retry after a lost
     * answer finds the lease gone.
     */
    suggestion: (body: r<CompleteSuggestion>, signal: AbortSignal) =>
      call("suggestion", body, LeaseResult, signal),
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
