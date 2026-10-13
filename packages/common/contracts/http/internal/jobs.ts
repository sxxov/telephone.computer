import { type } from "arktype";
import { ChatKey } from "../../primitives";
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
  },
  leaseGeneration: Positive,
  leaseMs: Positive,
  deviceConnectTimeoutMs: Positive,
  "window?": WindowDescriptor,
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
}).or({
  "+": "reject",
  windowsTotal: Count,
  windowsCommitted: Count,
  messagesProcessed: Count,
  lastWindowRef: Token,
});

export const CheckpointJob = type({ ...Lease, progress: JobProgress });

export const CompleteJob = type({
  ...Lease,
  resultSummary: {
    "+": "reject",
    "processedCount?": Count,
    "committedCount?": Count,
    "invalidatedCount?": Count,
  },
});

export const JobErrorCode = type(
  "'device_absent' | 'device_disconnected' | 'invalid_frame' | 'invalid_window' | 'window_too_large' | 'unsupported_kind' | 'worker_error' | 'worker_stopped'",
);
export type JobErrorCode = typeof JobErrorCode.infer;

export const FailJob = type({
  ...Lease,
  retryable: "boolean",
  errorCode: JobErrorCode,
});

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

/** Refusals before any job logic runs: a bad capability or a malformed request. */
export const InternalJobRefusal = type({
  "+": "reject",
  kind: "'unauthorized'",
}).or({ "+": "reject", kind: "'invalid_request'" });
export type InternalJobRefusal = typeof InternalJobRefusal.infer;
