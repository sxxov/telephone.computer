import { type } from "arktype";
import { MAX_COMMIT_USAGE_TASKS, MAX_HISTORY_JOB_WINDOWS } from "../../limits";
import { RejectedMemories } from "../../memory";
import { ChatKey } from "../../primitives";
import { OpaqueId } from "../../source";
import { HexSha256 } from "../../upload";
import { JobId, StreamTicket } from "../stream";

// Worker → API calls on the private listener, authenticated by the job capability.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);
const Token = type("string > 0")
  .atMostLength(128)
  .matching(/^[A-Za-z0-9_.:/-]+$/);

export const InternalJobParams = type({ "+": "reject", jobId: JobId });

export const WorkerJobKind = type(
  "'window' | 'history' | 'source_change' | 'suggest' | 'refine'",
);

/** A window job's content-free descriptor, as the device enqueued it. */
export const WindowDescriptor = type({
  "+": "reject",
  chatKey: ChatKey,
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: HexSha256,
}).narrow((window) => window.throughSeq >= window.fromSeq);
export type WindowDescriptor = typeof WindowDescriptor.infer;

/**
 * A history job's checkpoint (target §3): its window count, how many it
 * committed, the messages they held, and the index of its last finished window.
 */
export const HistoryProgress = type({
  "+": "reject",
  windowsTotal: Count,
  windowsCommitted: Count,
  messagesProcessed: Count,
  lastWindowRef: Token,
});
export type HistoryProgress = typeof HistoryProgress.infer;

/** One window of a history job, by its index in the run; the device streams it when the worker asks. */
export const HistoryWindowRef = type({
  "+": "reject",
  index: Count,
  fromSeq: Count,
  throughSeq: Count,
  messageCount: Count,
  digest: HexSha256,
}).narrow((window) => window.throughSeq >= window.fromSeq);
export type HistoryWindowRef = typeof HistoryWindowRef.infer;

export const ClaimJob = type({ "+": "reject" });
export const ClaimJobResult = type({
  "+": "reject",
  kind: "'claimed'",
  job: {
    "+": "reject",
    id: JobId,
    kind: WorkerJobKind,
    tenantId: Token.or("null"),
    attempt: Positive,
    /** The funding group: a window job generates options for it, a `suggest` job for its target. */
    "groupId?": Token,
  },
  leaseGeneration: Positive,
  leaseMs: Positive,
  deviceConnectTimeoutMs: Positive,
  "window?": WindowDescriptor,
  /** A history job's run, its windows in order and, on a retry, the checkpoint to resume after. */
  "history?": {
    "+": "reject",
    runId: Token,
    chatKey: ChatKey,
    windows: HistoryWindowRef.array()
      .atLeastLength(1)
      .atMostLength(MAX_HISTORY_JOB_WINDOWS),
    "progress?": HistoryProgress,
  },
  /**
   * A `suggest` job's target: the requesting device streams the chat named
   * here, ending with the target message, after at most the worker's
   * `SUGGEST_CONTEXT_MESSAGES` before it.
   */
  "suggest?": {
    "+": "reject",
    chatKey: ChatKey,
    targetKey: HexSha256,
    sourceMessageId: OpaqueId,
  },
  /**
   * A `refine` job's target and draft revision (P3-07): the requesting device
   * streams the target as a `suggest` job's device does, then one `draft`
   * frame for this revision.
   */
  "refine?": {
    "+": "reject",
    chatKey: ChatKey,
    targetKey: HexSha256,
    sourceMessageId: OpaqueId,
    draftRevision: Count,
  },
  /**
   * A window job that carries a remember request (P3-18): the request and
   * the message the user asked to remember. Content-free; the worker's
   * extraction cites that message when it holds anything worth keeping.
   */
  "remember?": {
    "+": "reject",
    requestId: Token,
    sourceMessageId: OpaqueId,
  },
  /** A fencing job's write fence for its chat, bumped by this claim; its commit carries it back. */
  "fenceGeneration?": Positive,
})
  .or({ "+": "reject", kind: "'busy'" })
  .or({ "+": "reject", kind: "'not_claimable'" });
export type ClaimJobResult = typeof ClaimJobResult.infer;

const Lease = { "+": "reject", leaseGeneration: Positive } as const;

export const HeartbeatJob = type(Lease);
export const HeartbeatJobResult = type({ "+": "reject", kind: "'ok'" })
  .or({ "+": "reject", kind: "'yield'" })
  .or({ "+": "reject", kind: "'lost'" });
export type HeartbeatJobResult = typeof HeartbeatJobResult.infer;

/** Content-free progress: counts and tokens only, matching the job kinds' schemas. */
export const JobProgress = type({
  "+": "reject",
  "processedCount?": Count,
  "committedCount?": Count,
  "lastId?": Token,
  "lastRef?": Token,
}).or(HistoryProgress);

/** A history job's checkpoint may record that the device could not supply the window it names. */
export const CheckpointJob = type({
  ...Lease,
  progress: JobProgress,
  "unavailableWindow?": Count,
});

/**
 * `POST /internal/v2/jobs/{id}/yield`: a history job that stopped after a
 * checkpoint (a live window waits, its run was paused or cancelled, or its
 * time budget ran out) goes back to the queue to resume from it.
 */
export const YieldJob = type(Lease);

/**
 * Why a worker job failed. `llm_unavailable`: the model provider timed out,
 * rate limited or failed; `spend_limited`: OpenAI refused for the project's
 * spend limit (C141), which is no failure of the job: `fail` puts the job back
 * to run after the probe interval without spending its attempts and records
 * the refusal for new paid work; `invalid_output`: extraction returned no usable
 * output twice in one window (P2-05). `source_changed`: the commit cited a
 * source message deleted or edited since the window was read;
 * `head_conflict`, `parent_deleted`, `source_time_conflict`,
 * `stale_revision`: a source edit was refused (P2-07, P2-13).
 * `access_changed`: a `suggest` job's group access kept changing during its
 * search (P3-06).
 */
export const JobErrorCode = type(
  "'device_absent' | 'device_disconnected' | 'invalid_frame' | 'invalid_window' | 'window_too_large' | 'unsupported_kind' | 'worker_error' | 'worker_stopped' | 'llm_unavailable' | 'spend_limited' | 'invalid_output' | 'source_changed' | 'head_conflict' | 'parent_deleted' | 'source_time_conflict' | 'stale_revision' | 'access_changed'",
);
export type JobErrorCode = typeof JobErrorCode.infer;

/**
 * The attempt's running usage total for one task, known or reserved (target
 * §6.1). Every commit of an attempt resends it, and so does its `fail`: a
 * model call the job paid for counts whether or not the job succeeds.
 */
export const TaskUsage = type({
  "+": "reject",
  task: Token,
  model: Token,
  usageKnown: "boolean",
  inputTokens: Count,
  outputTokens: Count,
  reasoningTokens: Count,
  cachedTokens: Count,
  costMicros: Count,
  reservedCostMicros: Count,
});

/**
 * Ends a job that has nothing to commit with a content-free summary. A job
 * whose model calls produced no commit (a `refine`) sends the attempt's usage
 * (one total per task), recorded in the batch that completes it.
 */
export const CompleteJob = type({
  ...Lease,
  resultSummary: {
    "+": "reject",
    "processedCount?": Count,
    "committedCount?": Count,
    "invalidatedCount?": Count,
    /** A history job's extraction counts over the windows of this lease (P2-05). */
    "mediaSkipped?": Count,
    "textTruncated?": Count,
    "rejected?": RejectedMemories,
  },
  "usage?": TaskUsage.array().atMostLength(MAX_COMMIT_USAGE_TASKS),
}).narrow(
  (body) =>
    body.usage === undefined ||
    new Set(body.usage.map((entry) => entry.task)).size === body.usage.length,
);
export type CompleteJob = typeof CompleteJob.infer;

/** A failure carries the attempt's usage so far (one total per task), recorded in the batch that fails the job. */
export const FailJob = type({
  ...Lease,
  retryable: "boolean",
  errorCode: JobErrorCode,
  usage: TaskUsage.array().atMostLength(MAX_COMMIT_USAGE_TASKS),
}).narrow(
  (body) =>
    new Set(body.usage.map((entry) => entry.task)).size === body.usage.length,
);
export type FailJob = typeof FailJob.infer;

/** Checkpoint, complete and fail answer whether the lease was still held. */
export const LeaseResult = type({ "+": "reject", kind: "'ok'" }).or({
  "+": "reject",
  kind: "'lost'",
});
export type LeaseResult = typeof LeaseResult.infer;

export const RedeemStreamTicket = type({ "+": "reject", ticket: StreamTicket });
export const RedeemStreamTicketResult = type({
  "+": "reject",
  kind: "'redeemed'",
  deviceId: Token,
}).or({ "+": "reject", kind: "'invalid_ticket'" });
export type RedeemStreamTicketResult = typeof RedeemStreamTicketResult.infer;

/**
 * 503: the job's tenant DB did not answer (or is not at a supported schema).
 * A claim's lease then expires and the job is retried; a commit is retried by the worker.
 */
export const TenantUnavailable = type({
  "+": "reject",
  kind: "'tenant_unavailable'",
});
export type TenantUnavailable = typeof TenantUnavailable.infer;

/**
 * 503: the job's tenant DB is behind the schema this API writes, and its
 * migration is queued. A claim returns the job to the queue without spending
 * an attempt; a commit is retried by the worker.
 */
export const SchemaMigrating = type({
  "+": "reject",
  kind: "'schema_migrating'",
});
export type SchemaMigrating = typeof SchemaMigrating.infer;

/**
 * Refusals before any job logic runs: a bad or expired capability (401), a
 * valid capability for another job than the one named (403), or a malformed
 * request (400).
 */
export const InternalJobRefusal = type({
  "+": "reject",
  kind: "'unauthorized'",
})
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'invalid_request'" });
export type InternalJobRefusal = typeof InternalJobRefusal.infer;
