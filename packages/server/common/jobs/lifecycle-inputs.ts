import { ChatKey } from "@common/contracts/primitives";
import type { JobEffects } from "@server/common/control-db/queries/jobs";
import { type } from "arktype";
import { JobKind, JobToken } from "./kinds";

const NonnegativeInteger = type("number.integer >= 0").narrow((value) =>
  Number.isSafeInteger(value),
);
const PositiveInteger = type("number.integer > 0").narrow((value) =>
  Number.isSafeInteger(value),
);
const Lease = type({
  jobId: JobToken,
  owner: JobToken,
  leaseGeneration: NonnegativeInteger,
  "+": "reject",
});
export const LeaseInput = Lease;

export const EnqueueInput = type({
  kind: JobKind,
  idempotencyKey: JobToken,
  priority: NonnegativeInteger,
  payload: "unknown",
  "tenantId?": JobToken,
  "chatKey?": ChatKey,
  "groupId?": JobToken,
  "runAfter?": NonnegativeInteger,
  "+": "reject",
});

export const ClaimInput = type({
  kinds: JobKind.array().atLeastLength(1),
  owner: JobToken,
  leaseMs: PositiveInteger,
  "+": "reject",
});

export const ClaimByIdInput = type({
  jobId: JobToken,
  machineId: JobToken,
  leaseMs: PositiveInteger,
  "+": "reject",
});

export const HeartbeatInput = Lease.merge({ leaseMs: PositiveInteger });
export const CheckpointInput = Lease.merge({
  progress: "unknown",
  "effects?": "unknown[]",
});
export const CompleteInput = Lease.merge({
  resultSummary: "unknown",
  "effects?": "unknown[]",
});
export const FailInput = Lease.merge({
  retryable: "boolean",
  errorCode: JobToken,
  "effects?": "unknown[]",
});
export const ReleaseInput = Lease.merge({ retryAfterMs: NonnegativeInteger });
export const DeferInput = Lease.merge({
  retryAfterMs: NonnegativeInteger,
  "effects?": "unknown[]",
});

export type EnqueueInput = typeof EnqueueInput.infer;
export type ClaimInput = typeof ClaimInput.infer;
export type ClaimByIdInput = typeof ClaimByIdInput.infer;
export type HeartbeatInput = typeof HeartbeatInput.infer;
export type CheckpointInput = Omit<typeof CheckpointInput.infer, "effects"> & {
  effects?: JobEffects;
};
export type CompleteInput = Omit<typeof CompleteInput.infer, "effects"> & {
  effects?: JobEffects;
};
export type FailInput = Omit<typeof FailInput.infer, "effects"> & {
  effects?: JobEffects;
};
export type LeaseInput = typeof LeaseInput.infer;
export type ReleaseInput = typeof ReleaseInput.infer;
export type DeferInput = Omit<typeof DeferInput.infer, "effects"> & {
  effects?: JobEffects;
};
