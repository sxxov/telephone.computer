import type { CompiledQuery, Selectable } from "kysely";
import type { ControlSchema } from "../schema";

export type Job = Selectable<ControlSchema["jobs"]>;
export type JobKind = Job["kind"];
export type JobEffects = readonly CompiledQuery<unknown>[];
export type LeaseRef = {
  jobId: string;
  owner: string;
  leaseGeneration: number;
  now: number;
};
export type EnqueueInput = {
  job: Pick<
    Job,
    | "id"
    | "kind"
    | "tenant_id"
    | "chat_key"
    | "group_id"
    | "idempotency_key"
    | "priority"
    | "max_attempts"
    | "run_after"
    | "payload"
    | "created_at"
    | "updated_at"
  >;
  maxQueuedJobs: number;
};
export type EnqueueResult =
  | { kind: "enqueued" | "duplicate"; jobId: string }
  | { kind: "capacity_exhausted" };
export type EnqueueManyInput = {
  jobs: readonly EnqueueInput["job"][];
  maxQueuedJobs: number;
};
export type ClaimInput = {
  kinds: readonly JobKind[];
  owner: string;
  now: number;
  leaseMs: number;
  offset: number;
  migrationConcurrency: number;
};
export type ClaimByIdInput = {
  jobId: string;
  machineId: string;
  now: number;
  leaseMs: number;
};
export type ClaimByIdResult =
  { kind: "claimed"; job: Job } | { kind: "busy" | "not_claimable" };
export type LeaseResult = { kind: "ok" | "lost" };
export type HeartbeatInput = LeaseRef & {
  leaseMs: number;
  effects: JobEffects;
};
export type CheckpointInput = LeaseRef & {
  progress: string;
  effects: JobEffects;
};
export type CompleteInput = LeaseRef & {
  resultSummary: string;
  effects: JobEffects;
};
export type FailInput = LeaseRef & {
  retryable: boolean;
  errorCode: string;
  runAfter: number;
  effects: JobEffects;
};
export type ReleaseInput = LeaseRef & { retryAfterMs: number };
export type DeferInput = LeaseRef & {
  retryAfterMs: number;
  effects: JobEffects;
};
export type ReapInput = { now: number; limit: number };
export type ReapResult = {
  requeued: number;
  failedFinal: number;
  total: number;
  expired: readonly { kind: string; count: number }[];
};
export type JobStatistics = {
  kind: JobKind;
  queued: number;
  leased: number;
  queueAgeMs: number;
};
